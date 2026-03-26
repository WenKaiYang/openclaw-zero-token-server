import { createLogger, format, transports } from 'winston';

const { combine, timestamp, printf, colorize } = format;

const logFormat = printf(({ level, message, timestamp, ...metadata }) => {
  let msg = `${timestamp} [${level}] ${message}`;
  if (Object.keys(metadata).length > 0) {
    msg += ` ${JSON.stringify(metadata)}`;
  }
  return msg;
});

export function createLoggerInstance(name: string) {
  return createLogger({
    level: process.env.LOG_LEVEL || 'info',
    format: combine(
      colorize(),
      timestamp({ format: 'YYYY-MM-DD HH:mm:ss' }),
      printf(({ level, message, timestamp, ...metadata }) => {
        let msg = `${timestamp} [${name}] [${level}] ${message}`;
        if (Object.keys(metadata).length > 0) {
          msg += ` ${JSON.stringify(metadata)}`;
        }
        return msg;
      })
    ),
    transports: [
      new transports.Console(),
      new transports.File({
        filename: 'zero-token-server.log',
        maxsize: 10485760, // 10MB
        maxFiles: 5
      })
    ]
  });
}

export default createLoggerInstance;