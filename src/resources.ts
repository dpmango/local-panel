import type { Project, Service } from './types.ts';

export function backgroundService(service: Service): boolean {
  return service.kind === 'discovered' &&
    service.expected === 'manual' &&
    !service.control?.label &&
    !service.control?.available &&
    !service.issues?.length &&
    !service.workerTasks;
}

export function resourceGroups(project: Project) {
  const groups = {
    main: { cpuPercent: 0, memoryBytes: 0 },
    background: { cpuPercent: 0, memoryBytes: 0 },
  };
  for (const service of project.services) {
    const group = groups[backgroundService(service) ? 'background' : 'main'];
    group.cpuPercent += service.cpuPercent;
    group.memoryBytes += service.memoryBytes;
  }
  return groups;
}
