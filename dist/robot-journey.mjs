// Original illustrative Workbench assembly. The editor converts the mount to a hinge.
export function createArmAssembly() {
  return {
    schema: 'aura-workbench-v1',
    parts: [
      { id: 'base', type: 'chassis', x: 0, y: 0, angle: 0 },
      { id: 'arm', type: 'long-link', x: 0, y: .235, angle: 0 }
    ],
    connections: [{
      id: 'pivot',
      a: { part: 'base', port: 'mount' },
      b: { part: 'arm', port: 'mount' }
    }]
  }
}
