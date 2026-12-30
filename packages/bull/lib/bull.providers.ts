import {
  createConditionalDepHolder,
  getQueueToken,
  IConditionalDepHolder,
} from '@nestjs/bull-shared';
import {
  flatten,
  OnApplicationShutdown,
  OnModuleDestroy,
  Provider,
} from '@nestjs/common';
import Bull from 'bull';
import { Queue } from 'bull';
import { BullQueueProcessor } from './bull.types.js';
import { BullModuleOptions } from './interfaces/bull-module-options.interface.js';
import {
  BULL_CONFIG_DEFAULT_TOKEN,
  getQueueOptionsToken,
  getSharedConfigToken,
} from './utils/index.js';
import { isAdvancedProcessor } from './utils/is-advanced-processor.util.js';
import { isAdvancedSeparateProcessor } from './utils/is-advanced-separate-processor.util.js';
import { isProcessorCallback } from './utils/is-processor-callback.util.js';
import { isSeparateProcessor } from './utils/is-separate-processor.util.js';

function buildQueue(options: BullModuleOptions): Queue {
  const queueName = options.name ? options.name : 'default';
  const queue: Queue = options?.url
    ? new Bull(queueName, options.url, options)
    : new Bull(queueName, options);

  if (options.processors) {
    options.processors.forEach((processor: BullQueueProcessor) => {
      let args = [];
      if (isAdvancedProcessor(processor)) {
        args.push(processor.name, processor.concurrency, processor.callback);
      } else if (isAdvancedSeparateProcessor(processor)) {
        args.push(processor.name, processor.concurrency, processor.path);
      } else if (isSeparateProcessor(processor)) {
        args.push(processor);
      } else if (isProcessorCallback(processor)) {
        args.push(processor);
      }
      args = args.filter((arg) => typeof arg !== 'undefined');
      queue.process.call(queue, ...args);
    });
  }
  (queue as unknown as OnModuleDestroy).onModuleDestroy = async function (
    this: Queue,
  ) {
    // Pausing a queue that is already closed would open its connection again
    if ((this as Queue & { closing?: Promise<void> }).closing) {
      return;
    }
    await this.pause(true).catch(() => undefined);
  };
  (queue as unknown as OnApplicationShutdown).onApplicationShutdown = function (
    this: Queue,
  ) {
    return this.close();
  };
  return queue;
}

export function createQueueOptionProviders(
  options: BullModuleOptions[],
): Provider[] {
  const providers = options.map((option) => {
    const optionalSharedConfigHolder = createConditionalDepHolder(
      getSharedConfigToken(option.configKey),
      BULL_CONFIG_DEFAULT_TOKEN,
    );
    return [
      optionalSharedConfigHolder,
      {
        provide: getQueueOptionsToken(option.name),
        useFactory: (optionalDepHolder: IConditionalDepHolder<Bull.Queue>) => {
          return {
            ...optionalDepHolder.getDependencyRef(option.name),
            ...option,
          };
        },
        inject: [optionalSharedConfigHolder],
      },
    ];
  });
  return flatten(providers);
}

export function createQueueProviders(options: BullModuleOptions[]): Provider[] {
  return options.map((option) => ({
    provide: getQueueToken(option.name),
    useFactory: (o: BullModuleOptions) => {
      const queueName = o.name || option.name;
      return buildQueue({ ...o, name: queueName });
    },
    inject: [getQueueOptionsToken(option.name)],
  }));
}
