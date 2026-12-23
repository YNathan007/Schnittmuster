import { nest, type NestOptions, type NestPart, type NestResult } from "./nest";

export interface Request {
  parts: NestPart[];
  options: NestOptions;
}
export interface Response {
  result: NestResult;
  done: boolean;
}

const post = (message: Response) => self.postMessage(message);

self.onmessage = (e: MessageEvent<Request>) => {
  const { parts, options } = e.data;
  const result = nest(parts, options, 4000, (better) => post({ result: better, done: false }));
  post({ result, done: true });
};
