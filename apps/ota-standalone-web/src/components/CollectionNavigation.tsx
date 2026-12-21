import { Icon } from './ConsoleUi'
import type { CollectionTab } from '../pages/CloudCollectionPage'

export function CollectionNavigation({ active, onOpen }: { active: boolean; onOpen: (tab: CollectionTab) => void }) {
  const sections: { tab: CollectionTab; label: string }[] = [
    { tab: 'overview', label: '采集总览' }, { tab: 'competition', label: '竞争圈分析' },
    { tab: 'config', label: '采集配置' },
    { tab: 'records', label: '采集记录' }, { tab: 'settings', label: '采集设置' },
  ]
  return (
    <details
      className={`collection-navigation${active ? ' active' : ''}`}
      onBlur={(event) => {
        if (!event.currentTarget.contains(event.relatedTarget)) {
          event.currentTarget.open = false
        }
      }}
      onKeyDown={(event) => {
        if (event.key === 'Escape' && event.currentTarget.open) {
          event.preventDefault()
          event.currentTarget.open = false
          event.currentTarget.querySelector('summary')?.focus()
        }
      }}
    >
      <summary><Icon name="refresh" />采集<Icon name="chevron" size={14} /></summary>
      <div className="collection-submenu">
        {sections.map(({ tab, label }) => <button key={tab} type="button" onClick={event => {
          event.currentTarget.closest('details')!.open = false
          onOpen(tab)
        }}>{label}</button>)}
        <a href="https://www.sfgzt.cn/ota-collector/" target="_blank" rel="noopener noreferrer">
          原采集助手<Icon name="arrow" size={16} />
        </a>
      </div>
    </details>
  )
}
