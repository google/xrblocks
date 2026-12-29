import {Injectable} from '../../utils/DependencyInjection';

/**
 * Base class for custom scripted actions passed to
 * `SimulatorUser.loadJourney()`.
 */
export class SimulatorUserAction implements Injectable {
  static dependencies = {};
  async init(_options: object = {}) {}
  async play(_options: object = {}) {}
}
