import { Icon } from './ConsoleUi'
import type { CollectionTab } from '../pages/CloudCollectionPage'

export function CollectionNavigation({ active, onOpen }: { active: boolean; onOpen: (tab: CollectionTab) => void }) {
  return <button className={active?'active':''} type="button" onClick={()=>onOpen('overview')}>
    <Icon name="refresh"/>采集管理
  </button>
}
