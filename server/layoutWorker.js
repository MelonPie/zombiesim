// Draws a map of Survival beside the running game: that takes one to two seconds, in which every room would stand still.
import { parentPort, workerData } from 'worker_threads';
import { generateWorld } from '../shared/worldgen.js';

parentPort.postMessage(generateWorld(workerData.seed));
