// Copyright 2024 Signal Messenger, LLC
// SPDX-License-Identifier: AGPL-3.0-only

import * as sinon from 'sinon';
import { assert } from 'chai';
import { join } from 'node:path';
import { createWriteStream, existsSync } from 'node:fs';
import fsExtra from 'fs-extra';

import * as Bytes from '../../Bytes.std.ts';
import {
  AttachmentBackupManager,
  runAttachmentBackupJob,
} from '../../jobs/AttachmentBackupManager.preload.ts';
import type {
  AttachmentBackupJobType,
  CoreAttachmentBackupJobType,
  StandardAttachmentBackupJobType,
  ThumbnailAttachmentBackupJobType,
} from '../../types/AttachmentBackup.std.ts';
import { DataReader, DataWriter } from '../../sql/Client.dom.ts';
import { getRandomBytes } from '../../Crypto.node.ts';
import { APPLICATION_OCTET_STREAM, IMAGE_JPEG } from '../../types/MIME.std.ts';
import { createName, getRelativePath } from '../../util/attachmentPath.node.ts';
import { getAbsoluteAttachmentPath } from '../../util/migrations.preload.ts';
import {
  encryptAttachmentV2,
  generateKeys,
} from '../../AttachmentCrypto.node.ts';
import { HTTPError } from '../../types/HTTPError.std.ts';
import { itemStorage } from '../../textsecure/Storage.dom.ts';

const { ensureFile } = fsExtra;

const TRANSIT_CDN = 2;
const TRANSIT_CDN_FOR_NEW_UPLOAD = 42;
const BACKUP_CDN = 3;

const RELATIVE_ATTACHMENT_PATH = getRelativePath(createName());
const LOCAL_ENCRYPTION_KEYS = Bytes.toBase64(generateKeys());
const ATTACHMENT_SIZE = 1476;

describe('AttachmentBackupManager/JobManager', function attachmentBackupManager(this: Mocha.Suite) {
  let backupManager: AttachmentBackupManager | undefined;
  let runJob: sinon.SinonSpy;
  let copyBackupMedia: sinon.SinonStub;
  let backupsService = {};
  let encryptAndUploadAttachment: sinon.SinonStub;
  let sandbox: sinon.SinonSandbox;
  let clock: sinon.SinonFakeTimers;
  let isInCall: sinon.SinonStub;

  function composeJob(
    index: number,
    overrides: Partial<CoreAttachmentBackupJobType['data']> = {}
  ): StandardAttachmentBackupJobType {
    const mediaName = `mediaName${index}`;

    return {
      mediaName,
      type: 'standard',
      receivedAt: index,
      data: {
        path: RELATIVE_ATTACHMENT_PATH,
        contentType: IMAGE_JPEG,
        keys: 'AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA=',
        version: 2,
        localKey: LOCAL_ENCRYPTION_KEYS,
        transitCdnInfo: {
          cdnKey: 'transitCdnKey',
          cdnNumber: TRANSIT_CDN,
          uploadTimestamp: Date.now(),
        },
        size: ATTACHMENT_SIZE,
        ...overrides,
      },
    };
  }

  function composeThumbnailJob(
    index: number,
    overrides: Partial<ThumbnailAttachmentBackupJobType['data']> = {}
  ): ThumbnailAttachmentBackupJobType {
    const mediaName = `thumbnail${index}_thumbnail` as const;

    return {
      mediaName,
      type: 'thumbnail',
      receivedAt: index,
      data: {
        fullsizePath: RELATIVE_ATTACHMENT_PATH,
        fullsizeSize: ATTACHMENT_SIZE,
        contentType: IMAGE_JPEG,
        version: 2,
        localKey: LOCAL_ENCRYPTION_KEYS,

        ...overrides,
      },
    };
  }

  before(async () => {
    const absolutePath = getAbsoluteAttachmentPath(RELATIVE_ATTACHMENT_PATH);
    await ensureFile(absolutePath);
    await DataWriter.ensureFilePermissions();
    await encryptAttachmentV2({
      plaintext: {
        absolutePath: join(__dirname, '../../../fixtures/kitten-1-64-64.jpg'),
      },
      keys: Bytes.fromBase64(LOCAL_ENCRYPTION_KEYS),
      needIncrementalMac: false,
      sink: createWriteStream(absolutePath),
    });
  });

  beforeEach(async () => {
    await DataWriter.removeAll();

    await itemStorage.put('masterKey', Bytes.toBase64(getRandomBytes(32)));
    await itemStorage.put('backupMediaRootKey', getRandomBytes(32));

    sandbox = sinon.createSandbox();
    clock = sandbox.useFakeTimers({
      toFake: ['setTimeout', 'clearTimeout', 'Date'],
    });
    isInCall = sandbox.stub().returns(false);

    copyBackupMedia = sandbox
      .stub()
      .returns(Promise.resolve([{ result: { cdn: BACKUP_CDN } }]));

    backupsService = {
      credentials: {
        getForToday: () => Promise.resolve({ backupAuth: {} }),
      },
      getBackupCdnInfo: () => ({
        isInBackupTier: false,
      }),
    };

    encryptAndUploadAttachment = sinon.stub().returns({
      cdnKey: 'newKeyOnTransitTier',
      cdnNumber: TRANSIT_CDN_FOR_NEW_UPLOAD,
    });
    const decryptAttachmentV2ToSink = sinon.stub();

    const abortController = new AbortController();
    runJob = sandbox.stub().callsFake((job: AttachmentBackupJobType) => {
      return runAttachmentBackupJob(
        job,
        { abortSignal: abortController.signal, isLastAttempt: false },
        {
          // @ts-expect-error incomplete stubbing
          backupsService,
          copyBackupMedia,
          getAbsoluteAttachmentPath,
          doesAttachmentExist: async relativePath =>
            existsSync(getAbsoluteAttachmentPath(relativePath)),
          encryptAndUploadAttachment,
          decryptAttachmentV2ToSink,
        }
      );
    });

    backupManager = new AttachmentBackupManager({
      ...AttachmentBackupManager.defaultParams,
      shouldHoldOffOnStartingQueuedJobs: isInCall,
      runJob,
    });
  });

  afterEach(async () => {
    sandbox.restore();
    clock.runAll();
    await backupManager?.stop();
    await DataWriter.removeAll();
    await itemStorage.fetch({ DataReader, DataWriter });
  });

  function assertAt<T>(array: Array<T>, index: number): T {
    assert.ok(
      index >= 0 && index < array.length,
      `index out of bounds: ${index}`
    );
    // oxlint-disable-next-line typescript/no-non-null-assertion
    return array[index]!;
  }

  async function addJobs(
    num: number,
    overrides: Partial<StandardAttachmentBackupJobType['data']> = {}
  ): Promise<Array<StandardAttachmentBackupJobType>> {
    const jobs = new Array(num)
      .fill(null)
      .map((_, idx) => composeJob(idx, overrides));
    for (const job of jobs) {
      // oxlint-disable-next-line no-await-in-loop
      await backupManager?.addJob(job);
    }
    return jobs;
  }

  async function addThumbnailJobs(
    num: number,
    overrides: Partial<ThumbnailAttachmentBackupJobType['data']> = {}
  ): Promise<Array<ThumbnailAttachmentBackupJobType>> {
    const jobs = new Array(num)
      .fill(null)
      .map((_, idx) => composeThumbnailJob(idx, overrides));
    for (const job of jobs) {
      // oxlint-disable-next-line no-await-in-loop
      await backupManager?.addJob(job);
    }
    return jobs;
  }

  function waitForJobToBeStarted(
    job: CoreAttachmentBackupJobType,
    attempts = 0
  ) {
    return backupManager?.waitForJobToBeStarted({ ...job, attempts });
  }

  function waitForJobToBeCompleted(
    job: CoreAttachmentBackupJobType,
    attempts = 0
  ) {
    return backupManager?.waitForJobToBeCompleted({ ...job, attempts });
  }

  function assertRunJobCalledWith(jobs: Array<CoreAttachmentBackupJobType>) {
    return assert.strictEqual(
      JSON.stringify(runJob.getCalls().map(call => call.args[0].mediaName)),
      JSON.stringify(jobs.map(job => job.mediaName))
    );
  }

  function assertCopiedFrom(
    callIndex: number,
    { sourceKey, cdn }: { sourceKey: string; cdn: number }
  ) {
    const item = copyBackupMedia.getCall(callIndex).args[0].items[0];
    assert.strictEqual(item.sourceKey, sourceKey);
    assert.strictEqual(item.sourceAttachmentCdn, cdn);
  }

  async function getAllSavedJobs(): Promise<Array<AttachmentBackupJobType>> {
    return DataWriter.getNextAttachmentBackupJobs({
      limit: 1000,
      timestamp: Infinity,
    });
  }

  it('runs 3 jobs at a time in descending receivedAt order, fullsize first', async () => {
    const jobs = await addJobs(5);
    const thumbnailJobs = await addThumbnailJobs(5);

    const job0Started = waitForJobToBeStarted(assertAt(jobs, 0));
    const job2Started = waitForJobToBeStarted(assertAt(jobs, 2));
    const job0ThumbnailCompleted = waitForJobToBeCompleted(
      assertAt(thumbnailJobs, 0)
    );

    // Confirm they are saved to DB
    const allJobs = await getAllSavedJobs();
    assert.strictEqual(allJobs.length, 10, 'initial setup');

    await backupManager?.start();
    await job2Started;

    assert.strictEqual(runJob.callCount, 3);
    assertRunJobCalledWith([
      assertAt(jobs, 4),
      assertAt(jobs, 3),
      assertAt(jobs, 2),
    ]);

    await job0Started;
    assert.strictEqual(runJob.callCount, 5, 'first calls');
    assertRunJobCalledWith([
      assertAt(jobs, 4),
      assertAt(jobs, 3),
      assertAt(jobs, 2),
      assertAt(jobs, 1),
      assertAt(jobs, 0),
    ]);

    await job0ThumbnailCompleted;
    assert.strictEqual(runJob.callCount, 10, 'all calls');

    assertRunJobCalledWith([
      assertAt(jobs, 4),
      assertAt(jobs, 3),
      assertAt(jobs, 2),
      assertAt(jobs, 1),
      assertAt(jobs, 0),
      assertAt(thumbnailJobs, 4),
      assertAt(thumbnailJobs, 3),
      assertAt(thumbnailJobs, 2),
      assertAt(thumbnailJobs, 1),
      assertAt(thumbnailJobs, 0),
    ]);
    assert.strictEqual((await getAllSavedJobs()).length, 0);
  });

  it('with transitCdnInfo, will copy to backup tier', async () => {
    const jobs = await addJobs(1);
    const jobCompleted = waitForJobToBeCompleted(assertAt(jobs, 0));
    await backupManager?.start();
    await jobCompleted;
    assert.strictEqual(copyBackupMedia.callCount, 1);
    assert.strictEqual(encryptAndUploadAttachment.callCount, 0);

    assertCopiedFrom(0, { sourceKey: 'transitCdnKey', cdn: TRANSIT_CDN });
  });

  it('with transitCdnInfo, will upload to attachment tier if copy operation returns FileNotFoundOnTransitTier', async () => {
    copyBackupMedia
      .onFirstCall()
      .returns(Promise.resolve([{ result: 'sourceNotFound' }]));

    copyBackupMedia
      .onSecondCall()
      .returns(Promise.resolve([{ result: { cdn: BACKUP_CDN } }]));

    const jobs = await addJobs(1);
    const jobCompleted = waitForJobToBeCompleted(assertAt(jobs, 0));
    await backupManager?.start();
    await jobCompleted;
    assert.strictEqual(encryptAndUploadAttachment.callCount, 1);
    assert.strictEqual(copyBackupMedia.callCount, 2);

    assertCopiedFrom(0, { sourceKey: 'transitCdnKey', cdn: TRANSIT_CDN });
    assertCopiedFrom(1, {
      sourceKey: 'newKeyOnTransitTier',
      cdn: TRANSIT_CDN_FOR_NEW_UPLOAD,
    });

    const allRemainingJobs = await getAllSavedJobs();
    assert.strictEqual(allRemainingJobs.length, 0);
  });

  it('without transitCdnInfo, will upload then copy', async () => {
    const jobs = await addJobs(1, { transitCdnInfo: undefined });
    const jobCompleted = waitForJobToBeCompleted(assertAt(jobs, 0));

    await backupManager?.start();
    await jobCompleted;

    assert.strictEqual(copyBackupMedia.callCount, 1);
    assert.strictEqual(encryptAndUploadAttachment.callCount, 1);

    // Job removed
    const allRemainingJobs = await getAllSavedJobs();
    assert.strictEqual(allRemainingJobs.length, 0);
  });

  it('without transitCdnInfo, will permanently remove job if file not found at path', async () => {
    const jobs = await addJobs(1, {
      transitCdnInfo: undefined,
      path: 'nothing/here',
    });
    const jobCompleted = waitForJobToBeCompleted(assertAt(jobs, 0));

    await backupManager?.start();
    await jobCompleted;

    assert.strictEqual(copyBackupMedia.callCount, 0);
    assert.strictEqual(encryptAndUploadAttachment.callCount, 0);

    // Job removed
    const allRemainingJobs = await getAllSavedJobs();
    assert.strictEqual(allRemainingJobs.length, 0);
  });

  it('pauses if it receives a retryAfter', async () => {
    const jobs = await addJobs(5, { transitCdnInfo: undefined });
    const job0Started = waitForJobToBeStarted(assertAt(jobs, 0));
    const job2Started = waitForJobToBeStarted(assertAt(jobs, 2));

    encryptAndUploadAttachment.throws(
      new HTTPError('Rate limited', {
        code: 429,
        headers: { 'retry-after': '100' },
      })
    );
    await backupManager?.start();
    await job2Started;

    assert.strictEqual(runJob.callCount, 3);
    assertRunJobCalledWith([
      assertAt(jobs, 4),
      assertAt(jobs, 3),
      assertAt(jobs, 2),
    ]);

    // no jobs have occurred
    await clock.tickAsync(50000);
    assert.strictEqual(runJob.callCount, 3);

    encryptAndUploadAttachment.returns({
      cdnKey: 'newKeyOnTransitTier',
      cdnNumber: TRANSIT_CDN_FOR_NEW_UPLOAD,
    });

    await clock.tickAsync(100000);
    await job0Started;
    assert.strictEqual(runJob.callCount, 8);
    assertRunJobCalledWith([
      assertAt(jobs, 4),
      assertAt(jobs, 3),
      assertAt(jobs, 2),
      assertAt(jobs, 4),
      assertAt(jobs, 3),
      assertAt(jobs, 2),
      assertAt(jobs, 1),
      assertAt(jobs, 0),
    ]);
  });

  describe('thumbnail backups', () => {
    it('addJobAndMaybeThumbnailJob conditionally adds thumbnail job', async () => {
      const jobForVisualAttachment = composeJob(0);
      const jobForNonVisualAttachment = composeJob(1, {
        contentType: APPLICATION_OCTET_STREAM,
      });

      await backupManager?.addJobAndMaybeThumbnailJob(jobForVisualAttachment);
      await backupManager?.addJobAndMaybeThumbnailJob(
        jobForNonVisualAttachment
      );

      const thumbnailMediaName = `${jobForVisualAttachment.mediaName}_thumbnail`;
      const allJobs = await getAllSavedJobs();
      assert.strictEqual(allJobs.length, 3);
      assert.sameMembers(
        allJobs.map(job => job.mediaName),
        ['mediaName1', 'mediaName0', thumbnailMediaName]
      );
    });
  });
});
