/**
 * WorkerClient.js — sends requests to a tracking worker and waits for answers.
 *
 * A request goes out as `{id, type, ...}` and comes back as `{id, result}` or
 * `{id, error}`. A worker may also post `{progress}` with a text to show.
 */
export class WorkerClient {
  /**
   * @param {!URL} url The script of a classic worker.
   * @param {function(string)=} onProgress Called with status strings.
   */
  constructor(url, onProgress) {
    this._requests = new Map();
    this._lastId = 0;
    this._worker = new Worker(url);
    this._worker.onmessage = ({data}) => {
      if (data.progress) onProgress?.(data.progress);
      else this._settle(data);
    };
    this._worker.onerror = (event) => {
      this._rejectAll(event.message || 'The tracking worker failed.');
    };
  }

  /**
   * Starts a worker and waits until it has loaded its models.
   *
   * @param {!URL} url The script of a classic worker.
   * @param {function(string)=} onProgress Called with status strings.
   * @return {!Promise<!WorkerClient>} The ready worker.
   */
  static async load(url, onProgress) {
    const client = new WorkerClient(url, onProgress);
    try {
      await client.request({type: 'load'});
    } catch (error) {
      client.close();
      throw error;
    }
    return client;
  }

  /**
   * Sends one request.
   *
   * @param {!Object} message The request; `type` says what to do.
   * @param {!Array<!Transferable>=} transfer Objects to hand over.
   * @return {!Promise<*>} The worker's answer.
   */
  request(message, transfer = []) {
    return new Promise((resolve, reject) => {
      if (!this._worker) throw new Error('The tracking worker was closed.');
      const id = ++this._lastId;
      this._requests.set(id, {resolve, reject});
      this._worker.postMessage({id, ...message}, transfer);
    });
  }

  /** Stops the worker. Open requests fail. */
  close() {
    this._worker?.terminate();
    this._worker = null;
    this._rejectAll('The tracking worker was closed.');
  }

  _settle({id, result, error}) {
    const request = this._requests.get(id);
    this._requests.delete(id);
    if (error !== undefined) request?.reject(new Error(error));
    else request?.resolve(result);
  }

  _rejectAll(reason) {
    for (const {reject} of this._requests.values()) reject(new Error(reason));
    this._requests.clear();
  }
}
