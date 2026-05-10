import { Provider, Type } from '@nestjs/common';
import { BaseConfig } from './base.config.js';

export const ConfigProvider = <T extends BaseConfig>(clazz: Type<T>) => {
  return {
    provide: clazz,
    useFactory: (): T => new clazz().validate(),
  } as Provider;
};
