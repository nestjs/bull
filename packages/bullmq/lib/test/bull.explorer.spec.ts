import { DiscoveryModule } from '@nestjs/core';
import { Module } from '@nestjs/core/injector/module.js';
import { Test, TestingModule } from '@nestjs/testing';
import { Job, Queue } from 'bullmq';
import {
  getQueueToken,
  OnWorkerEvent,
  Processor,
  ProcessorDecoratorService,
  QueueEventsHost,
  QueueEventsListener,
  WorkerHost,
} from '../index.js';
import { BullMetadataAccessor } from '../bull-metadata.accessor.js';
import { BullExplorer } from '../bull.explorer.js';
import { BullModule } from '../bull.module.js';
import { getFlowProducerToken } from '../utils/index.js';

const workerCtorSpy = vi.fn();
const queueEventsSpy = vi.fn();
vi.mock('bullmq', async (importOriginal) => {
  const actual = await importOriginal<typeof import('bullmq')>();
  return {
    ...actual,
    Worker: class {
      constructor() {
        workerCtorSpy(...arguments);
      }

      close = vi.fn();
    },
    QueueEvents: class {
      constructor() {
        queueEventsSpy(...arguments);
      }

      close = vi.fn();
    },
  };
});

describe('BullExplorer', () => {
  let bullExplorer: BullExplorer;
  let moduleRef: TestingModule;

  beforeAll(async () => {
    moduleRef = await Test.createTestingModule({
      imports: [DiscoveryModule],
      providers: [
        BullExplorer,
        BullMetadataAccessor,
        ProcessorDecoratorService,
      ],
    }).compile();

    bullExplorer = moduleRef.get(BullExplorer);
  });
  afterAll(async () => {
    await moduleRef.close();
  });
  describe('handleProcessor', () => {
    const queueName = 'test_queue';
    const queue = {
      name: queueName,
      opts: { connection: { host: 'localhost', port: 6380 } },
    } as Partial<Queue>;

    @Processor(queueName)
    class FixtureProcessor extends WorkerHost {
      async process(job: Job<any, any, string>, token?: string): Promise<any> {}
    }

    it('should instantiate Bull worker based on the processor class', () => {
      const instance = new FixtureProcessor();

      bullExplorer.handleProcessor(
        instance,
        queueName,
        queue.opts,
        null as unknown as Module,
        false,
      );
      expect(workerCtorSpy).toHaveBeenCalledWith(
        queueName,
        expect.any(Function),
        expect.objectContaining({ connection: queue.opts.connection }),
      );
      expect(instance.worker).not.toBeUndefined();
    });

    it('should instantiate Bull worker with the appropriate worker options', () => {
      const workerOptions = { concurrency: 3 };

      @Processor(queueName, workerOptions)
      class ProcessorWithConcurrency extends WorkerHost {
        async process(
          job: Job<any, any, string>,
          token?: string,
        ): Promise<any> {}
      }

      const instance = new ProcessorWithConcurrency();

      bullExplorer.handleProcessor(
        instance as any,
        queueName,
        queue.opts,
        null as unknown as Module,
        false,
        workerOptions,
      );

      expect(workerCtorSpy).toHaveBeenCalledWith(
        queueName,
        expect.any(Function),
        expect.objectContaining({
          concurrency: 3,
          connection: queue.opts.connection,
        }),
      );
    });
    it('should pass telemetry option to the worker constructor', () => {
      const instance = new FixtureProcessor();

      // Create a mock telemetry object that satisfies the Telemetry interface
      const mockTelemetry = {
        instrumentJob: vi.fn(),
        tracer: {
          startSpan: vi.fn(),
          currentSpan: vi.fn(),
          withSpan: vi.fn(),
          withContext: vi.fn(),
          bind: vi.fn(),
        } as any, // Cast to any to bypass type checking for tracer
        contextManager: {
          active: vi.fn(),
          with: vi.fn(),
          bind: vi.fn(),
          getMetadata: vi.fn(),
          fromMetadata: vi.fn(),
        } as any, // Cast to any to bypass type checking for contextManager
      };

      // Add telemetry to queue options
      const queueOptsWithTelemetry = {
        ...queue.opts,
        telemetry: mockTelemetry,
      };

      bullExplorer.handleProcessor(
        instance,
        queueName,
        queueOptsWithTelemetry,
        null as unknown as Module,
        false,
      );

      expect(workerCtorSpy).toHaveBeenCalledWith(
        queueName,
        expect.any(Function),
        expect.objectContaining({
          connection: queue.opts.connection,
          telemetry: mockTelemetry,
        }),
      );
    });

    it('should pass skipVersionCheck option to the worker constructor', () => {
      const instance = new FixtureProcessor();

      bullExplorer.handleProcessor(
        instance,
        queueName,
        { ...queue.opts, skipVersionCheck: true },
        null as unknown as Module,
        false,
      );

      expect(workerCtorSpy).toHaveBeenCalledWith(
        queueName,
        expect.any(Function),
        expect.objectContaining({
          connection: queue.opts.connection,
          skipVersionCheck: true,
        }),
      );
    });

    it('should let worker options override the queue skipVersionCheck option', () => {
      const instance = new FixtureProcessor();

      bullExplorer.handleProcessor(
        instance,
        queueName,
        { ...queue.opts, skipVersionCheck: true },
        null as unknown as Module,
        false,
        { skipVersionCheck: false },
      );

      expect(workerCtorSpy).toHaveBeenCalledWith(
        queueName,
        expect.any(Function),
        expect.objectContaining({ skipVersionCheck: false }),
      );
    });

    it('should pass defaultWorkerOptions from queue options to the worker constructor', () => {
      const instance = new FixtureProcessor();

      bullExplorer.handleProcessor(
        instance,
        queueName,
        {
          ...queue.opts,
          defaultWorkerOptions: { lockDuration: 60_000, drainDelay: 30 },
        },
        null as unknown as Module,
        false,
      );

      expect(workerCtorSpy).toHaveBeenCalledWith(
        queueName,
        expect.any(Function),
        expect.objectContaining({
          connection: queue.opts.connection,
          lockDuration: 60_000,
          drainDelay: 30,
        }),
      );
    });

    it('should merge shared options, defaultWorkerOptions, and processor options in precedence order', () => {
      const instance = new FixtureProcessor();

      bullExplorer.handleProcessor(
        instance,
        queueName,
        {
          ...queue.opts,
          skipVersionCheck: false,
          defaultWorkerOptions: {
            skipVersionCheck: true,
            lockDuration: 60_000,
            drainDelay: 30,
          },
        },
        null as unknown as Module,
        false,
        { concurrency: 10, drainDelay: 5 },
      );

      expect(workerCtorSpy).toHaveBeenCalledWith(
        queueName,
        expect.any(Function),
        expect.objectContaining({
          connection: queue.opts.connection,
          skipVersionCheck: true,
          lockDuration: 60_000,
          drainDelay: 5,
          concurrency: 10,
        }),
      );
    });

    it('should pass backendFactory to the worker constructor when provided in worker options', () => {
      const mockBackendFactory = vi.fn();
      const workerOptions = { backendFactory: mockBackendFactory };

      @Processor(queueName, workerOptions)
      class ProcessorWithBackendFactory extends WorkerHost {
        async process(job: Job<any, any, string>): Promise<any> {}
      }

      const instance = new ProcessorWithBackendFactory();

      bullExplorer.handleProcessor(
        instance as any,
        queueName,
        queue.opts,
        null as unknown as Module,
        false,
        workerOptions,
      );

      expect(workerCtorSpy).toHaveBeenCalledWith(
        queueName,
        expect.any(Function),
        expect.objectContaining({ connection: queue.opts.connection }),
        mockBackendFactory,
      );
    });

    it('should inherit backendFactory from queue options when not provided in worker options', () => {
      const mockBackendFactory = vi.fn();
      const queueWithBackend = {
        name: queueName,
        opts: {
          connection: { host: 'localhost', port: 6380 },
          backendFactory: mockBackendFactory,
        },
      } as Partial<Queue>;

      const instance = new FixtureProcessor();

      bullExplorer.handleProcessor(
        instance as any,
        queueName,
        queueWithBackend.opts,
        null as unknown as Module,
        false,
      );

      expect(workerCtorSpy).toHaveBeenCalledWith(
        queueName,
        expect.any(Function),
        expect.objectContaining({
          connection: queueWithBackend.opts.connection,
        }),
        mockBackendFactory,
      );
    });

    it('should default to "default" queue name when registering processor without queue name', async () => {
      @Processor({})
      class DefaultQueueProcessor extends WorkerHost {
        async process(job: Job<any, any, string>): Promise<any> {}
      }

      const mockQueue = {
        name: 'default',
        opts: { connection: { host: 'localhost', port: 6380 } },
      };

      const localModule = await Test.createTestingModule({
        imports: [DiscoveryModule],
        providers: [
          BullExplorer,
          BullMetadataAccessor,
          DefaultQueueProcessor,
          ProcessorDecoratorService,
        ],
      }).compile();

      const explorer = localModule.get(BullExplorer);
      vi.spyOn(explorer, 'getQueueOptions').mockReturnValue(mockQueue.opts);
      explorer.registerWorkers();

      expect(workerCtorSpy).toHaveBeenCalledWith(
        'default',
        expect.any(Function),
        expect.objectContaining({ connection: mockQueue.opts.connection }),
      );

      await localModule.close();
    });
  });

  describe('registerWorkers', () => {
    const queueName = 'test_queue';

    @Processor(queueName)
    class AliasedProcessor extends WorkerHost {
      async process(job: Job<any, any, string>, token?: string): Promise<any> {}

      @OnWorkerEvent('completed')
      onCompleted() {}
    }

    it('should create a single worker for a processor registered with useExisting', async () => {
      workerCtorSpy.mockClear();
      const onSpy = vi.fn();
      const testingModule = await Test.createTestingModule({
        imports: [DiscoveryModule],
        providers: [
          BullExplorer,
          BullMetadataAccessor,
          ProcessorDecoratorService,
          AliasedProcessor,
          { provide: 'PROCESSOR_ALIAS', useExisting: AliasedProcessor },
        ],
      }).compile();
      const explorer = testingModule.get(BullExplorer);
      vi.spyOn(explorer, 'getQueueOptions').mockReturnValue({
        connection: { host: 'localhost', port: 6380 },
      });
      vi.spyOn(
        BullExplorer.prototype as any,
        'handleWorkerEvents',
      ).mockImplementation(onSpy);

      explorer.registerWorkers();

      expect(workerCtorSpy).toHaveBeenCalledTimes(1);
      expect(onSpy).toHaveBeenCalledTimes(1);

      await testingModule.close();
    });

    it('should create a single worker when a factory provider returns the same processor', async () => {
      workerCtorSpy.mockClear();
      const onSpy = vi.fn();
      const testingModule = await Test.createTestingModule({
        imports: [DiscoveryModule],
        providers: [
          BullExplorer,
          BullMetadataAccessor,
          ProcessorDecoratorService,
          AliasedProcessor,
          {
            provide: 'PROCESSOR_FACTORY',
            useFactory: (processor: AliasedProcessor) => processor,
            inject: [AliasedProcessor],
          },
        ],
      }).compile();
      const explorer = testingModule.get(BullExplorer);
      vi.spyOn(explorer, 'getQueueOptions').mockReturnValue({
        connection: { host: 'localhost', port: 6380 },
      });
      vi.spyOn(
        BullExplorer.prototype as any,
        'handleWorkerEvents',
      ).mockImplementation(onSpy);

      explorer.registerWorkers();

      expect(workerCtorSpy).toHaveBeenCalledTimes(1);
      expect(onSpy).toHaveBeenCalledTimes(1);

      await testingModule.close();
    });
  });

  describe('registerQueueEventListeners', () => {
    const queueName = 'test_queue';

    @QueueEventsListener(queueName)
    class EventsListener extends QueueEventsHost {}

    it('should instantiate Bull queue events classes', async () => {
      const mockQueue = {
        name: queueName,
        opts: { connection: { host: 'localhost', port: 6380 } },
      };
      moduleRef = await Test.createTestingModule({
        imports: [DiscoveryModule],
        providers: [
          BullExplorer,
          BullMetadataAccessor,
          EventsListener,
          ProcessorDecoratorService,
        ],
      }).compile();

      bullExplorer = moduleRef.get(BullExplorer);

      vi.spyOn(bullExplorer, 'getQueueOptions').mockReturnValue(mockQueue.opts);
      bullExplorer.registerQueueEventListeners();

      expect(queueEventsSpy).toHaveBeenCalledWith(
        queueName,
        expect.objectContaining(mockQueue.opts),
      );
    });
    it('should instantiate queue events once for a listener registered with useExisting', async () => {
      queueEventsSpy.mockClear();
      const testingModule = await Test.createTestingModule({
        imports: [DiscoveryModule],
        providers: [
          BullExplorer,
          BullMetadataAccessor,
          EventsListener,
          { provide: 'LISTENER_ALIAS', useExisting: EventsListener },
          ProcessorDecoratorService,
        ],
      }).compile();
      const explorer = testingModule.get(BullExplorer);
      vi.spyOn(explorer, 'getQueueOptions').mockReturnValue({
        connection: { host: 'localhost', port: 6380 },
      });

      explorer.registerQueueEventListeners();

      expect(queueEventsSpy).toHaveBeenCalledTimes(1);

      await testingModule.close();
    });
    it('should instantiate queue events once when a factory provider returns the same listener', async () => {
      queueEventsSpy.mockClear();
      const testingModule = await Test.createTestingModule({
        imports: [DiscoveryModule],
        providers: [
          BullExplorer,
          BullMetadataAccessor,
          EventsListener,
          {
            provide: 'LISTENER_FACTORY',
            useFactory: (listener: EventsListener) => listener,
            inject: [EventsListener],
          },
          ProcessorDecoratorService,
        ],
      }).compile();
      const explorer = testingModule.get(BullExplorer);
      vi.spyOn(explorer, 'getQueueOptions').mockReturnValue({
        connection: { host: 'localhost', port: 6380 },
      });

      explorer.registerQueueEventListeners();

      expect(queueEventsSpy).toHaveBeenCalledTimes(1);

      await testingModule.close();
    });
    it('should pass telemetry option to queue events constructor', async () => {
      const mockTelemetry = {
        instrumentJob: vi.fn(),
        tracer: {
          startSpan: vi.fn(),
          currentSpan: vi.fn(),
          withSpan: vi.fn(),
          withContext: vi.fn(),
          bind: vi.fn(),
        } as any,
        contextManager: {
          active: vi.fn(),
          with: vi.fn(),
          bind: vi.fn(),
          getMetadata: vi.fn(),
          fromMetadata: vi.fn(),
        } as any,
      };

      const mockQueue = {
        name: queueName,
        opts: {
          connection: { host: 'localhost', port: 6380 },
          telemetry: mockTelemetry,
        },
      };

      moduleRef = await Test.createTestingModule({
        imports: [DiscoveryModule],
        providers: [
          BullExplorer,
          BullMetadataAccessor,
          EventsListener,
          ProcessorDecoratorService,
        ],
      }).compile();

      bullExplorer = moduleRef.get(BullExplorer);

      vi.spyOn(bullExplorer, 'getQueueOptions').mockReturnValue(mockQueue.opts);
      bullExplorer.registerQueueEventListeners();

      expect(queueEventsSpy).toHaveBeenCalledWith(
        queueName,
        expect.objectContaining({
          connection: mockQueue.opts.connection,
          telemetry: mockTelemetry,
        }),
      );
    });

    it('should pass skipVersionCheck option to queue events constructor', async () => {
      const mockQueue = {
        name: queueName,
        opts: {
          connection: { host: 'localhost', port: 6380 },
          skipVersionCheck: true,
        },
      };

      moduleRef = await Test.createTestingModule({
        imports: [DiscoveryModule],
        providers: [
          BullExplorer,
          BullMetadataAccessor,
          EventsListener,
          ProcessorDecoratorService,
        ],
      }).compile();

      bullExplorer = moduleRef.get(BullExplorer);

      vi.spyOn(bullExplorer, 'getQueueOptions').mockReturnValue(mockQueue.opts);
      bullExplorer.registerQueueEventListeners();

      expect(queueEventsSpy).toHaveBeenCalledWith(
        queueName,
        expect.objectContaining({
          connection: mockQueue.opts.connection,
          skipVersionCheck: true,
        }),
      );
    });

    it('should pass backendFactory to queue events constructor', async () => {
      const mockBackendFactory = vi.fn();
      const mockQueue = {
        name: queueName,
        opts: {
          connection: { host: 'localhost', port: 6380 },
          backendFactory: mockBackendFactory,
        },
      };

      vi.spyOn(bullExplorer, 'getQueueOptions').mockReturnValue(mockQueue.opts);
      bullExplorer.registerQueueEventListeners();

      expect(queueEventsSpy).toHaveBeenCalledWith(
        queueName,
        expect.objectContaining({
          connection: mockQueue.opts.connection,
        }),
        mockBackendFactory,
      );
    });

    it('should not pass defaultWorkerOptions to queue events constructor', async () => {
      queueEventsSpy.mockClear();
      const mockQueue = {
        name: queueName,
        opts: {
          connection: { host: 'localhost', port: 6380 },
          defaultWorkerOptions: { lockDuration: 60_000, drainDelay: 30 },
        },
      };

      vi.spyOn(bullExplorer, 'getQueueOptions').mockReturnValue(mockQueue.opts);
      bullExplorer.registerQueueEventListeners();

      expect(queueEventsSpy).toHaveBeenCalledTimes(1);
      const [, passedOpts] = queueEventsSpy.mock.calls[0];
      expect(passedOpts.lockDuration).toBeUndefined();
      expect(passedOpts.drainDelay).toBeUndefined();
    });
  });

  describe('getQueueOptions', () => {
    it('should return options associated with the given queue', async () => {
      const queueToken = getQueueToken('test');
      const queueOptions = {
        connection: { host: 'localhost', port: 65793 },
        sharedConnection: true,
      };
      const moduleRef = await Test.createTestingModule({
        imports: [BullModule.registerQueue({ name: 'test', ...queueOptions })],
      })
        .overrideProvider(queueToken)
        .useValue({ opts: queueOptions })
        .compile();

      const explorer = moduleRef.get(BullExplorer);

      const queueOpts = explorer.getQueueOptions(queueToken, 'test');
      expect(queueOpts).toBeDefined();
      expect(queueOpts).toEqual(queueOptions);

      await moduleRef.close();
    });
  });

  describe('getFlowProducerOptions', () => {
    it('should return options associated with the given flowProducer', async () => {
      const flowProducerToken = getFlowProducerToken('test');
      const flowProducerOptions = {
        connection: { host: 'localhost', port: 65793 },
        sharedConnection: true,
      };
      const moduleRef = await Test.createTestingModule({
        imports: [
          BullModule.registerFlowProducer({
            name: 'test',
            ...flowProducerOptions,
          }),
        ],
      })
        .overrideProvider(flowProducerToken)
        .useValue({ opts: flowProducerOptions })
        .compile();

      const explorer = moduleRef.get(BullExplorer);

      const flowProducerOpts = explorer.getFlowProducerOptions(
        flowProducerToken,
        'test',
      );
      expect(flowProducerOpts).toBeDefined();
      expect(flowProducerOpts).toEqual(flowProducerOptions);

      await moduleRef.close();
    });
  });
});
