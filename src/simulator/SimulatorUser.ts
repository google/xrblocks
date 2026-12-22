import {Registry} from '../core/components/Registry.js';
import {WaitFrame} from '../core/components/WaitFrame.js';
import {Script} from '../core/Script.js';
import {callInitWithDependencyInjection} from '../utils/DependencyInjection';

import {SimulatorUserAction} from './userActions/SimulatorUserAction.js';

export class SimulatorUser extends Script {
  static dependencies = {waitFrame: WaitFrame, registry: Registry};
  name = 'Simulator User';
  journeyId = 0;
  waitFrame!: WaitFrame;
  registry!: Registry;

  constructor() {
    super();
  }

  init({waitFrame, registry}: {waitFrame: WaitFrame; registry: Registry}) {
    this.waitFrame = waitFrame;
    this.registry = registry;
  }

  stopJourney() {
    ++this.journeyId;
  }

  isOnJourneyId(id: number) {
    return id == this.journeyId;
  }

  /**
   * Runs each action sequentially, awaiting dependency-injected `init()` before
   * `play()`. Rejects if an action declares a missing required dependency.
   */
  async loadJourney(actions: SimulatorUserAction[]) {
    console.log('Load journey');
    const currentJourneyId = ++this.journeyId;
    for (
      let i = 0;
      this.isOnJourneyId(currentJourneyId) && i < actions.length;
      ++i
    ) {
      await callInitWithDependencyInjection(
        actions[i],
        this.registry,
        undefined
      );
      if (!this.isOnJourneyId(currentJourneyId)) break;
      await actions[i].play({
        simulatorUser: this,
        journeyId: currentJourneyId,
        waitFrame: this.waitFrame,
      });
    }
    console.log('Journey finished');
  }
}
