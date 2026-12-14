export function getMonsterResource(type: string): 'crystals' | 'mushrooms' | 'souls' | undefined {
  switch (type) {
    case 'feather':
    case 'feathers':
    case 'scales':
    case 'synthetic':
      return 'crystals';
    case 'slime':
    case 'quills':
      return 'mushrooms';
    case 'normal':
    case 'fur':
      return 'souls';
    default:
      return undefined;
  }
}
