// Copyright 2026 Signal Messenger, LLC
// SPDX-License-Identifier: AGPL-3.0-only

import assert from 'assert';
import { Buffer } from 'buffer';
import createDebug from 'debug';
import { buffer, type RequestHandler } from 'micro';
import { post, type ServerRequest } from 'microrouter';
import type { ServerResponse } from 'http';
import type { ConditionalKeys } from 'type-fest';
import type { Device } from '../../../data/device';
import { $services } from '../../../../protos/compiled';
import { Server } from '../../base';
import { parsePassword } from '../../common';
import {
  GRPC_STATUS_OK,
  GRPC_STATUS_UNKNOWN,
  GRPC_STATUS_UNAUTHENTICATED,
  GrpcAuthError,
  GrpcStatusError,
} from './errors';

const debug = createDebug('mock:grpc');

export async function auth(
  server: Server,
  req: ServerRequest,
): Promise<Device | undefined> {
  const { username, password, error } = parsePassword(req);
  if (error) {
    debug('%s %s auth failed, error %j', req.method, req.url, error);
    return;
  }

  const device = await server.auth(username ?? '', password ?? '');
  if (!device) {
    debug('%s %s auth failed, need re-provisioning', req.method, req.url);
    return;
  }

  return device;
}

// A gRPC response over HTTP/2 always uses HTTP status 200; the actual gRPC
// status code is carried in the trailing HEADERS frame (`grpc-status`). `micro`
// has no notion of trailers, so we emit them via the HTTP/2 compat API. (Driving
// the raw stream directly conflicts with the Http2ServerResponse that `micro`
// holds and throws ERR_HTTP2_TRAILERS_ALREADY_SENT.)
export function sendGrpcResponse(
  res: ServerResponse,
  body: Buffer,
  status: number,
  message?: string,
  details?: Uint8Array<ArrayBuffer> | null,
): void {
  const trailers: Record<string, string> = {
    'grpc-status': String(status),
  };
  if (message !== undefined) {
    // Per the gRPC spec, `grpc-message` is percent-encoded.
    trailers['grpc-message'] = encodeURIComponent(message);
  }
  if (details != null) {
    trailers['grpc-status-details-bin'] =
      Buffer.from(details).toString('base64');
  }

  writeGrpcHeaders(res);
  res.addTrailers(trailers);
  res.end(body);
}

function writeGrpcHeaders(res: ServerResponse): void {
  if (res.headersSent) {
    return;
  }
  res.writeHead(200, { 'content-type': 'application/grpc' });
}

function sendGrpcError(
  res: ServerResponse,
  endpoint: keyof typeof $services,
  error: unknown,
): void {
  debug('gRPC handler error for %s', endpoint, error);
  let status: number;
  let details: Uint8Array<ArrayBuffer> | null;
  if (error instanceof GrpcStatusError) {
    status = error.code;
    details = error.details;
  } else if (error instanceof GrpcAuthError) {
    status = GRPC_STATUS_UNAUTHENTICATED;
    details = null;
  } else {
    status = GRPC_STATUS_UNKNOWN;
    details = null;
  }
  sendGrpcResponse(
    res,
    Buffer.alloc(0),
    status,
    error instanceof Error ? error.message : String(error),
    details,
  );
}

/** Prefixes a message with its uncompressed gRPC length header */
function encodeGrpcMessage(data: Uint8Array<ArrayBuffer>): Buffer {
  const header = Buffer.alloc(5);
  header.writeUint32BE(data.length, 1);
  return Buffer.concat([header, data]);
}

/** Splits a gRPC body into its length-prefixed messages */
function decodeGrpcMessages(
  body: Buffer,
): ReadonlyArray<Uint8Array<ArrayBuffer>> {
  assert(body.buffer instanceof ArrayBuffer);

  const messages: Array<Uint8Array<ArrayBuffer>> = [];
  let offset = 0;
  while (offset < body.length) {
    if (body.length - offset < 5) {
      throw new Error('gRPC message header is too short');
    }
    if (body[offset] !== 0) {
      throw new Error('Unsupported request compression');
    }

    const start = offset + 5;
    const end = start + body.readUint32BE(offset + 1);
    if (end > body.length) {
      throw new Error('Invalid gRPC message size');
    }

    messages.push(body.subarray(start, end) as Uint8Array<ArrayBuffer>);
    offset = end;
  }
  return messages;
}

export type GrpcRequest<Endpoint extends keyof typeof $services> = ReturnType<
  (typeof $services)[Endpoint]['Request']['decode']
>;

export type GrpcResponse<Endpoint extends keyof typeof $services> = Parameters<
  (typeof $services)[Endpoint]['Response']['encode']
>[0];

type GrpcUnaryEndpoint = ConditionalKeys<
  typeof $services,
  { isRequestStream: false; isResponseStream: false }
>;

type GrpcStreamEndpoint = Exclude<keyof typeof $services, GrpcUnaryEndpoint>;

/** Route for a unary RPC. Streaming RPCs use `grpcStreamRoute` */
export function grpcRoute<Endpoint extends GrpcUnaryEndpoint>(
  server: Server,
  endpoint: Endpoint,
  handler: (
    request: GrpcRequest<Endpoint>,
    device: Device | undefined,
  ) => Promise<GrpcResponse<Endpoint>>,
): RequestHandler {
  const definition = $services[endpoint];
  return post(`/${endpoint}`, async (httpReq, res) => {
    try {
      const raw = await buffer(httpReq);
      assert(Buffer.isBuffer(raw));
      assert(raw.buffer instanceof ArrayBuffer);

      if (raw.length < 5) {
        throw new Error('gRPC request is too short');
      }

      if (raw[0] !== 0) {
        throw new Error('Unsupported request compression');
      }

      const len = raw.readUint32BE(1);
      if (raw.length !== 5 + len) {
        throw new Error('Invalid gRPC request size');
      }

      const grpcRequest = definition.Request.decode(
        raw.subarray(5, 5 + len) as Uint8Array<ArrayBuffer>,
      );

      const device = await auth(server, httpReq);

      const response = await handler(
        grpcRequest as Parameters<typeof handler>[0],
        device,
      );

      const data = (
        definition.Response.encode as (
          params: unknown,
        ) => Uint8Array<ArrayBuffer>
      )(response);
      sendGrpcResponse(res, encodeGrpcMessage(data), GRPC_STATUS_OK);
    } catch (error) {
      sendGrpcError(res, endpoint, error);
    }
  });
}

/**
 * Route for an RPC that streams requests, responses, or both. Each response
 * the handler yields is sent right away.
 */
export function grpcStreamRoute<Endpoint extends GrpcStreamEndpoint>(
  server: Server,
  endpoint: Endpoint,
  handler: (
    requests: ReadonlyArray<GrpcRequest<Endpoint>>,
    device: Device | undefined,
  ) => AsyncIterable<GrpcResponse<Endpoint>>,
): RequestHandler {
  const definition = $services[endpoint];
  const Response = definition.Response as {
    encode: (params: unknown) => Uint8Array<ArrayBuffer>;
  };
  return post(`/${endpoint}`, async (httpReq, res) => {
    try {
      const raw = await buffer(httpReq);
      assert(Buffer.isBuffer(raw));

      const requests = decodeGrpcMessages(raw).map((message) => {
        return definition.Request.decode(message) as GrpcRequest<Endpoint>;
      });

      const device = await auth(server, httpReq);

      for await (const response of handler(requests, device)) {
        const data = Response.encode(response);
        writeGrpcHeaders(res);
        res.write(encodeGrpcMessage(data));
      }
      sendGrpcResponse(res, Buffer.alloc(0), GRPC_STATUS_OK);
    } catch (error) {
      sendGrpcError(res, endpoint, error);
    }
  });
}

export function authenticatedGrpcRoute<Endpoint extends GrpcUnaryEndpoint>(
  server: Server,
  endpoint: Endpoint,
  handler: (
    grpcRequest: GrpcRequest<Endpoint>,
    device: Device,
  ) => Promise<GrpcResponse<Endpoint>>,
): RequestHandler {
  return grpcRoute(server, endpoint, async (grpcRequest, device) => {
    if (!device) {
      throw new GrpcAuthError('incorrect credentials');
    }

    return handler(grpcRequest, device);
  });
}
