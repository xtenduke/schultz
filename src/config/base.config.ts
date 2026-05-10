import { Logger } from '@nestjs/common';
import { AnySchema } from 'joi';

export abstract class BaseConfig {
  public validate(): this {
    const validationResult = this.schema?.validate(this, { allowUnknown: true });
    if (validationResult?.error) {
      throw new Error(`Failed validating ${this.constructor.name} - ${validationResult.error.message}`);
    }
    delete this.schema;
    Logger.log(`Loaded config ${this.constructor.name}`);
    return this;
  }

  public abstract schema?: AnySchema;

  public static getNumber(value: string | undefined): number | undefined {
    try {
      if (value) return parseInt(value, 10);
    } catch {
      return undefined;
    }
  }
}
