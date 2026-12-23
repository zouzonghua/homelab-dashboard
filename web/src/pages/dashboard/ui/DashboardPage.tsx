import { Button } from '@base-ui/react/button'
import { useDashboard } from '../model/use-dashboard'
import { useDashboardLayout } from '../model/use-dashboard-layout'
import DashboardModals from './DashboardModals'
import Header from './Header'
import ShortcutHelp from './ShortcutHelp'
import { useDashboardKeyboard } from '../model/use-dashboard-keyboard'
import ServiceGrid from './ServiceGrid'

export default function DashboardPage() {
  const dashboard = useDashboard()
  const { layout, toggleLayout } = useDashboardLayout()
  const keyboard = useDashboardKeyboard(dashboard, toggleLayout)

  if (dashboard.loading) return (
    <div className="chassis-app">
      <div className="chassis-header" aria-hidden="true">
        <div className="toolbar">
          {[0, 1, 2, 3].map((index) => <span key={index} className="chassis-icon-button loading-placeholder" />)}
        </div>
      </div>
      <div role="status" className="chassis-rack">
        <span className="sr-only">Loading dashboard</span>
        <div className="category-grid loading-grid" aria-hidden="true">
          {[0, 1, 2, 3].map((index) => (
            <div className="rack-section" key={index}>
              <div className="rack-section__header">
                <span className="loading-placeholder loading-title" />
              </div>
              <div className="rack-section__services">
                <div className="drive-bay loading-placeholder" />
                <div className="drive-bay loading-placeholder" />
              </div>
            </div>
          ))}
        </div>
      </div>
    </div>
  )

  if (dashboard.error) return (
    <div className="chassis-app">
      <div className="chassis-error">{dashboard.error}</div>
    </div>
  )

  return (
    <div className="chassis-app">
      <Header
        onOpenHelp={keyboard.openHelp}
        layout={layout}
        onToggleLayout={toggleLayout}
        onExportConfig={dashboard.exportConfig}
        onImportConfig={dashboard.importConfig}
        onOpenAuditLogs={dashboard.openAuditLogs}
        onAddCategory={dashboard.openAddCategory}
        isEditMode={dashboard.isEditMode}
        onToggleEditMode={dashboard.toggleEditMode}
      />

      {dashboard.isEditMode && (
        <div className="chassis-edit-bar">
          <div className="edit-bar-content">
            <div className="edit-bar-label">
              <svg className="edit-indicator" fill="currentColor" viewBox="0 0 20 20">
                <path d="M13.586 3.586a2 2 0 112.828 2.828l-.793.793-2.828-2.828.793-.793zM11.379 5.793L3 14.172V17h2.828l8.38-8.379-2.83-2.828z" />
              </svg>
              <span >Edit mode enabled</span>
              <span className="edit-hint">Drag icons or logos to reorder, then use the buttons to edit content</span>
            </div>
            <Button
              onClick={dashboard.toggleEditMode}
              className="chassis-button"
            >
              Done
            </Button>
          </div>
        </div>
      )}

      {import.meta.env.VITE_HOMELAB_DEMO === '1' && (
        <p className="chassis-cloud-note" role="status">
          Public demo · no login required. Changes stay in your browser.{' '}
          <Button className="chassis-button" onClick={async () => {
            if (!window.confirm('Reset your demo changes to the sample configuration?')) return
            const { demoTransport } = await import('@/shared/api/demo')
            demoTransport.reset()
            window.location.reload()
          }}>Reset demo</Button>
        </p>
      )}
      {dashboard.config?.statusMode === 'disabled' && import.meta.env.VITE_HOMELAB_DEMO !== '1' && (
        <p className="chassis-cloud-note" role="status">Cloud monitoring is disabled. Service links and saved monitor settings are preserved.</p>
      )}
      {dashboard.config?.statusMode === 'poll' && (
        <p className="chassis-cloud-note">Cloud monitoring checks only configured public HTTPS origins.</p>
      )}
      <ServiceGrid
        categories={dashboard.config?.items || []}
        layout={layout}
        placements={dashboard.config?.masonryPlacements}
        columns={dashboard.config?.columns || 4}
        onOpenEditService={dashboard.openEditService}
        onOpenAddService={dashboard.openAddService}
        onDeleteService={dashboard.deleteService}
        onDeleteCategory={dashboard.deleteCategory}
        onOpenEditCategory={dashboard.openEditCategory}
        onReorderCategories={dashboard.reorderCategories}
        onReorderServices={dashboard.reorderServices}
        isEditMode={dashboard.isEditMode}
        serviceStatus={dashboard.serviceStatus}
      />

      <DashboardModals
        isAddingCategory={dashboard.isAddingCategory}
        isEditMode={dashboard.isEditMode}
        editingService={dashboard.editingService}
        addingService={dashboard.addingService}
        editingCategory={dashboard.editingCategory}
        auditLogsOpen={dashboard.auditLogsOpen}
        auditLogs={dashboard.auditLogs}
        auditLogsLoading={dashboard.auditLogsLoading}
        auditLogsError={dashboard.auditLogsError}
        onRefreshAuditLogs={dashboard.refetchAuditLogs}
        onCloseAuditLogs={dashboard.closeAuditLogs}
        onCloseAddCategory={dashboard.closeAddCategory}
        onAddCategory={dashboard.addCategory}
        onCloseEditService={dashboard.closeEditService}
        onEditService={dashboard.editService}
        onDeleteService={dashboard.deleteService}
        onCloseAddService={dashboard.closeAddService}
        onAddService={dashboard.addService}
        onCloseEditCategory={dashboard.closeEditCategory}
        onEditCategory={dashboard.editCategory}
        onDeleteCategory={dashboard.deleteCategory}
      />

      <ShortcutHelp open={keyboard.helpOpen} onClose={keyboard.closeHelp} />


    </div>
  )
}
