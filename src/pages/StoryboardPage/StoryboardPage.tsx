import { useParams } from 'react-router-dom'
import { StoryboardLaunchpad } from './StoryboardLaunchpad'
import { StoryboardProject } from './StoryboardProject'

export function StoryboardPage() {
  const { projectId } = useParams<{ projectId?: string }>()
  if (!projectId) return <StoryboardLaunchpad />
  return <StoryboardProject key={projectId} projectId={projectId} />
}
