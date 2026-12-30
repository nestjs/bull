import { Module } from '@nestjs/common';
import { NestFactory } from '@nestjs/core';
import Bull, { type Job, type Queue } from 'bull';
import {
  BullModule,
  getQueueToken,
  InjectQueue,
  Process,
  Processor,
} from '../lib/index.js';

const redis = { host: '0.0.0.0', port: 6380, db: 1 };

describe('Shutdown', () => {
  it('should let an active job add to another queue while the app closes', async () => {
    const sourceName = 'shutdown_source';
    const targetName = 'shutdown_target';

    let releaseJob!: () => void;
    const jobReleased = new Promise<void>((resolve) => (releaseJob = resolve));
    let jobStarted!: () => void;
    const started = new Promise<void>((resolve) => (jobStarted = resolve));
    const outcome: { added?: boolean; error?: string } = {};

    @Processor(sourceName)
    class SourceProcessor {
      constructor(@InjectQueue(targetName) private readonly target: Queue) {}

      @Process()
      async process(job: Job): Promise<void> {
        jobStarted();
        await jobReleased;
        try {
          await this.target.add({ parent: job.id });
          outcome.added = true;
        } catch (err) {
          outcome.error = (err as Error).message;
        }
      }
    }

    @Module({
      imports: [
        BullModule.registerQueue(
          { name: sourceName, redis },
          { name: targetName, redis },
        ),
      ],
      providers: [SourceProcessor],
    })
    class AppModule {}

    const app = await NestFactory.createApplicationContext(AppModule, {
      logger: false,
    });
    const source = app.get<Queue>(getQueueToken(sourceName));
    const target = app.get<Queue>(getQueueToken(targetName));
    await target.obliterate({ force: true });

    // Release the job once the target queue has been closed, or after a grace
    // period if the application waits for the job first.
    const closeTarget = target.close.bind(target);
    target.close = async () => {
      await closeTarget();
      releaseJob();
    };
    setTimeout(() => releaseJob(), 1000).unref();

    await source.add({});
    await started;
    await app.close();

    expect(outcome).toEqual({ added: true });

    const check = new Bull(targetName, { redis });
    expect(await check.getWaitingCount()).toBe(1);
    await check.obliterate({ force: true });
    await check.close();
  });

  it('should not reconnect a queue that was closed before the app', async () => {
    const queueName = 'shutdown_closed';

    @Processor(queueName)
    class ClosedProcessor {
      @Process()
      process() {}
    }

    @Module({
      imports: [BullModule.registerQueue({ name: queueName, redis })],
      providers: [ClosedProcessor],
    })
    class AppModule {}

    const app = await NestFactory.createApplicationContext(AppModule, {
      logger: false,
    });
    const queue = app.get<Queue>(getQueueToken(queueName));

    // Wait until the queue listens for jobs, which takes a third connection.
    const completed = new Promise((resolve) =>
      queue.once('completed', resolve),
    );
    await queue.add({});
    await completed;

    await queue.close();
    await app.close();

    const { clients } = queue as unknown as { clients: { status: string }[] };
    expect(clients.map(({ status }) => status)).toEqual(['end', 'end', 'end']);
  });
});
