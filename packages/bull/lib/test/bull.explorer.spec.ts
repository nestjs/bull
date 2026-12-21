import { getQueueToken } from '@nestjs/bull-shared';
import { DiscoveryModule } from '@nestjs/core';
import { InstanceWrapper } from '@nestjs/core/injector/instance-wrapper.js';
import { Test, TestingModule } from '@nestjs/testing';
import { Process } from '../decorators/process.decorator.js';
import { Processor } from '../decorators/processor.decorator.js';
import { BullMetadataAccessor } from '../bull-metadata.accessor.js';
import { BullExplorer } from '../bull.explorer.js';
import { BullModule } from '../bull.module.js';

describe('BullExplorer', () => {
  let bullExplorer: BullExplorer;
  let moduleRef: TestingModule;

  beforeAll(async () => {
    moduleRef = await Test.createTestingModule({
      imports: [DiscoveryModule],
      providers: [BullExplorer, BullMetadataAccessor],
    }).compile();

    bullExplorer = moduleRef.get(BullExplorer);
  });
  afterAll(async () => {
    await moduleRef.close();
  });
  describe('handleProcessor', () => {
    it('should add the given function to the queue handlers', () => {
      const instance = { handler: vi.fn() };
      const queue = { process: vi.fn() } as any;
      bullExplorer.handleProcessor(instance, 'handler', queue, null, false);
      expect(queue.process).toHaveBeenCalledWith(expect.any(Function));
    });
    it('should add the given function to the queue handlers with concurrency', () => {
      const instance = { handler: vi.fn() };
      const queue = { process: vi.fn() } as any;
      const opts = { concurrency: 42 };
      bullExplorer.handleProcessor(
        instance,
        'handler',
        queue,
        null,
        false,
        opts,
      );
      expect(queue.process).toHaveBeenCalledWith(
        opts.concurrency,
        expect.any(Function),
      );
    });
    it('should add the given function to the queue handlers with concurrency with a 0 value', () => {
      const instance = { handler: vi.fn() };
      const queue = { process: vi.fn() } as any;
      const opts = { concurrency: 0 };
      bullExplorer.handleProcessor(
        instance,
        'handler',
        queue,
        null,
        false,
        opts,
      );
      expect(queue.process).toHaveBeenCalledWith(
        opts.concurrency,
        expect.any(Function),
      );
    });
    it('should add the given function to the queue handlers with name', () => {
      const instance = { handler: vi.fn() };
      const queue = { process: vi.fn() } as any;
      const opts = { name: 'test' };
      bullExplorer.handleProcessor(
        instance,
        'handler',
        queue,
        null,
        false,
        opts,
      );
      expect(queue.process).toHaveBeenCalledWith(
        opts.name,
        expect.any(Function),
      );
    });
    it('should add the given function to the queue handlers with concurrency and name', () => {
      const instance = { handler: vi.fn() };
      const queue = { process: vi.fn() } as any;
      const opts = { name: 'test', concurrency: 42 };

      bullExplorer.handleProcessor(
        instance,
        'handler',
        queue,
        null,
        false,
        opts,
      );
      expect(queue.process).toHaveBeenCalledWith(
        opts.name,
        opts.concurrency,
        expect.any(Function),
      );
    });
  });

  describe('handleListener', () => {
    it('should add the given function to the queue listeners for the given event', () => {
      const instance = { handler: vi.fn() };
      const queue = { on: vi.fn() } as any;
      const opts = { eventName: 'test' } as any;
      const wrapper = new InstanceWrapper();
      bullExplorer.handleListener(instance, 'handler', wrapper, queue, opts);
      expect(queue.on).toHaveBeenCalledWith(
        opts.eventName,
        expect.any(Function),
      );
    });
  });

  describe('getQueue', () => {
    it('should return the queue matching the given token', async () => {
      const queueToken = getQueueToken('test');
      const fakeQueue = 'I am a fake queue';

      const moduleRef = await Test.createTestingModule({
        imports: [BullModule.registerQueue({ name: 'test' })],
      })
        .overrideProvider(queueToken)
        .useValue(fakeQueue)
        .compile();

      const explorer = moduleRef.get(BullExplorer);

      const queue = explorer.getQueue(queueToken, 'test');
      expect(queue).toBeDefined();
      expect(queue).toBe(fakeQueue);

      await moduleRef.close();
    });
  });

  describe('explore', () => {
    it('should register handlers once for a provider with a useExisting alias', async () => {
      @Processor('alias-test')
      class AliasProcessor {
        @Process()
        handle() {}
      }

      const queue = { process: vi.fn(), on: vi.fn() };
      const testingModule = await Test.createTestingModule({
        imports: [DiscoveryModule],
        providers: [
          BullExplorer,
          BullMetadataAccessor,
          { provide: getQueueToken('alias-test'), useValue: queue },
          AliasProcessor,
          { provide: 'ALIAS', useExisting: AliasProcessor },
        ],
      }).compile();

      testingModule.get(BullExplorer).explore();

      expect(queue.process).toHaveBeenCalledTimes(1);

      await testingModule.close();
    });

    it('should register handlers once when a factory provider returns the same instance', async () => {
      @Processor('factory-test')
      class FactoryProcessor {
        @Process()
        handle() {}
      }

      const queue = { process: vi.fn(), on: vi.fn() };
      const testingModule = await Test.createTestingModule({
        imports: [DiscoveryModule],
        providers: [
          BullExplorer,
          BullMetadataAccessor,
          { provide: getQueueToken('factory-test'), useValue: queue },
          FactoryProcessor,
          {
            provide: 'FACTORY',
            useFactory: (processor: FactoryProcessor) => processor,
            inject: [FactoryProcessor],
          },
        ],
      }).compile();

      testingModule.get(BullExplorer).explore();

      expect(queue.process).toHaveBeenCalledTimes(1);

      await testingModule.close();
    });
  });
});
