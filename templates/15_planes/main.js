import * as THREE from 'three';
import * as xb from 'xrblocks';

class PlanesScene extends xb.Script {
  init() {
    this.add(new THREE.HemisphereLight(0xffffff, 0x3c4043, 3));
    this.object = new THREE.Mesh(
      new THREE.CylinderGeometry(0.09, 0.12, 0.22, 32),
      new THREE.MeshStandardMaterial({color: 0x4285f4, roughness: 0.35})
    );
    this.object.name = 'Placed object';
    this.object.visible = false;
    this.add(this.object);
    void xb.world
      .placeOnHorizontalSurface(this.object, {seconds: 15})
      .then((placed) => {
        this.object.visible = placed;
        this.ready = true;
      });
  }

  onSelectEnd(event) {
    if (!this.ready || event.reason !== 'released') return;
    const result = xb.world.findHorizontalPlacement(this.object);
    if (!result.ok) {
      console.info('No placement:', result.reason);
      return;
    }
    this.object.position.copy(result.position);
    this.object.quaternion.copy(result.quaternion);
    this.object.visible = true;
  }

  dispose() {
    this.object.geometry.dispose();
    this.object.material.dispose();
  }
}

const options = new xb.Options();
options.enablePlaneDetection();
options.world.planes.showDebugVisualizations = true;

xb.add(new PlanesScene());
await xb.init(options);
