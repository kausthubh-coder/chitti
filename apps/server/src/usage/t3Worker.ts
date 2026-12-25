import { parentPort, workerData } from "node:worker_threads";
import { readT3Usage, type T3Question } from "./t3.ts";

parentPort!.on("message", (question: T3Question) => parentPort!.postMessage(readT3Usage(workerData, question)));
