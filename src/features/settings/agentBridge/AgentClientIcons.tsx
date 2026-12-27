import type { BridgeClientId } from './bridgeClientCatalog'

export function AgentClientIcon({
  id,
  size = 20,
}: {
  id: BridgeClientId
  size?: number
}) {
  switch (id) {
    case 'antigravity':
      return (
        <svg
          width={size}
          height={size}
          viewBox="0 0 24 24"
          fill="none"
          aria-hidden="true"
          data-bridge-client-icon={id}
        >
          <defs>
            <linearGradient id="kj-ag-grad" x1="3" y1="20" x2="21" y2="4" gradientUnits="userSpaceOnUse">
              <stop offset="0%" stopColor="#4285F4" />
              <stop offset="35%" stopColor="#EA4335" />
              <stop offset="68%" stopColor="#FBBC05" />
              <stop offset="100%" stopColor="#34A853" />
            </linearGradient>
          </defs>
          <path
            d="M4.6 19.2C6.4 12.6 9.3 6.2 12 4.2C14.7 6.2 17.6 12.6 19.4 19.2"
            stroke="url(#kj-ag-grad)"
            strokeWidth="2.5"
            strokeLinecap="round"
            strokeLinejoin="round"
          />
          <path
            d="M7.6 15.6C9.5 13.5 14.5 13.5 16.4 15.6"
            stroke="url(#kj-ag-grad)"
            strokeWidth="2.2"
            strokeLinecap="round"
          />
        </svg>
      )

    case 'deepseek-harness':
      return (
        <svg
          width={size}
          height={size}
          viewBox="0 0 24 24"
          fill="none"
          aria-hidden="true"
          data-bridge-client-icon={id}
        >
          <path
            d="M19.8 11.4C19.3 8.1 16.3 5.8 12.6 6C9.7 6.1 7.6 7.9 6.6 10.3C5.3 9.8 4.2 8.9 3.6 7.7C3.2 9.4 3.8 11.1 5.1 12.1C3.9 12.6 3.1 13.6 2.8 14.8C4.4 14.9 5.8 14.4 6.9 13.6C8.1 16.2 10.8 18 14.1 18C17.8 18 20.5 15.4 20.6 12.3C20.6 12 20.3 11.6 19.8 11.4Z"
            fill="#4D6BFE"
          />
          <circle cx="15.4" cy="10.8" r="1.35" fill="#FFFFFF" />
          <path
            d="M11.6 6.2C12.3 4.8 13.6 4 15.1 4C14.8 5.1 14.2 5.9 13.4 6.4"
            stroke="#4D6BFE"
            strokeWidth="1.6"
            strokeLinecap="round"
          />
        </svg>
      )

    case 'codex':
      return (
        <svg
          width={size}
          height={size}
          viewBox="0 0 24 24"
          fill="none"
          aria-hidden="true"
          data-bridge-client-icon={id}
        >
          <circle cx="12" cy="12" r="10" fill="#1B1F27" />
          <g stroke="#F3F4F6" strokeWidth="1.55" strokeLinecap="round" strokeLinejoin="round">
            <path d="M12 5.4A3.2 3.2 0 0 1 15.8 8.6L12 10.8" />
            <path d="M17.7 8.7A3.2 3.2 0 0 1 16.8 13.6L13 11.4" />
            <path d="M17.7 15.3A3.2 3.2 0 0 1 13.1 17.5V13.2" />
            <path d="M12 18.6A3.2 3.2 0 0 1 8.2 15.4L12 13.2" />
            <path d="M6.3 15.3A3.2 3.2 0 0 1 7.2 10.4L11 12.6" />
            <path d="M6.3 8.7A3.2 3.2 0 0 1 10.9 6.5V10.8" />
          </g>
        </svg>
      )

    case 'claude-code':
      return (
        <svg
          width={size}
          height={size}
          viewBox="0 0 24 24"
          fill="none"
          aria-hidden="true"
          data-bridge-client-icon={id}
        >
          <g stroke="#D97757" strokeWidth="2.15" strokeLinecap="round">
            <line x1="12" y1="3.4" x2="12" y2="8.4" />
            <line x1="12" y1="15.6" x2="12" y2="20.6" />
            <line x1="3.4" y1="12" x2="8.4" y2="12" />
            <line x1="15.6" y1="12" x2="20.6" y2="12" />
            <line x1="5.9" y1="5.9" x2="9.4" y2="9.4" />
            <line x1="14.6" y1="14.6" x2="18.1" y2="18.1" />
            <line x1="18.1" y1="5.9" x2="14.6" y2="9.4" />
            <line x1="9.4" y1="14.6" x2="5.9" y2="18.1" />
          </g>
          <circle cx="12" cy="12" r="2.1" fill="#D97757" />
        </svg>
      )

    case 'cursor':
      return (
        <svg
          width={size}
          height={size}
          viewBox="0 0 24 24"
          fill="none"
          aria-hidden="true"
          data-bridge-client-icon={id}
        >
          <polygon points="12,3 20,7.5 12,12 4,7.5" fill="#F3F4F6" stroke="#6B7280" strokeWidth="0.9" strokeLinejoin="round" />
          <polygon points="4,7.5 12,12 12,21 4,16.5" fill="#D1D5DB" stroke="#6B7280" strokeWidth="0.9" strokeLinejoin="round" />
          <polygon points="20,7.5 12,12 12,21 20,16.5" fill="#9CA3AF" stroke="#6B7280" strokeWidth="0.9" strokeLinejoin="round" />
          <path d="M9.4 7.8L17.4 11.4L13.1 13.1L11.4 17.4L9.4 7.8Z" fill="#111827" />
        </svg>
      )

    case 'trae':
      return (
        <svg
          width={size}
          height={size}
          viewBox="0 0 24 24"
          fill="none"
          aria-hidden="true"
          data-bridge-client-icon={id}
        >
          <rect x="3" y="4" width="18" height="16" rx="3.5" fill="#0F1C16" stroke="#22E588" strokeWidth="2" />
          <circle cx="9.2" cy="11.8" r="1.7" fill="#22E588" />
          <circle cx="14.8" cy="11.8" r="1.7" fill="#22E588" />
          <path d="M9.5 15.8H14.5" stroke="#22E588" strokeWidth="1.6" strokeLinecap="round" />
        </svg>
      )

    case 'workbuddy':
      return (
        <svg
          width={size}
          height={size}
          viewBox="0 0 24 24"
          fill="none"
          aria-hidden="true"
          data-bridge-client-icon={id}
        >
          <defs>
            <linearGradient id="kj-wb-grad" x1="3" y1="3" x2="21" y2="21" gradientUnits="userSpaceOnUse">
              <stop offset="0%" stopColor="#5EEAD4" />
              <stop offset="55%" stopColor="#34D399" />
              <stop offset="100%" stopColor="#10B981" />
            </linearGradient>
          </defs>
          <rect x="2.5" y="2.5" width="19" height="19" rx="5" fill="url(#kj-wb-grad)" />
          <path
            d="M7.2 15.8V10.6L8.4 7.4L10.4 9.2H13.6L15.6 7.4L16.8 10.6V15.8C16.8 16.9 15.9 17.8 14.8 17.8H9.2C8.1 17.8 7.2 16.9 7.2 15.8Z"
            fill="#FFFFFF"
          />
          <circle cx="10.2" cy="13.2" r="1" fill="#10B981" />
          <circle cx="13.8" cy="13.2" r="1" fill="#10B981" />
        </svg>
      )

    case 'doubao-work':
      return <svg width={size} height={size} viewBox="0 0 24 24" fill="currentColor" aria-hidden data-bridge-client-icon={id}>
        <path fillRule="evenodd" d="M3 19V5a3 3 0 0 1 3-3h4a10 10 0 1 1 0 20H6a3 3 0 0 1-3-3Zm5-2h2a5 5 0 1 0 0-10H8Z" />
      </svg>
    case 'more':
    default:
      return (
        <svg
          width={size}
          height={size}
          viewBox="0 0 24 24"
          fill="none"
          aria-hidden="true"
          data-bridge-client-icon={id}
        >
          <path
            d="M9 4.5V9M15 4.5V9M6.5 9H17.5V12.2C17.5 15.1 15.1 17.4 12 17.4C8.9 17.4 6.5 15.1 6.5 12.2V9ZM12 17.4V20.5"
            stroke="#9CA3AF"
            strokeWidth="2"
            strokeLinecap="round"
            strokeLinejoin="round"
          />
        </svg>
      )
  }
}
