// Pomade — name prompt for creating files/folders from the tree (Wave 2a).
// Reuses the Projects panel Modal shell (Electron has no window.prompt).

import { useState } from 'react'

import { Modal } from '../../components/Modal'
import { Button, TextInput } from '../../components/fields'

interface NamePromptProps {
  title: string
  placeholder?: string
  onSubmit: (name: string) => void
  onClose: () => void
}

export function NamePrompt({
  title,
  placeholder,
  onSubmit,
  onClose
}: NamePromptProps): React.JSX.Element {
  const [name, setName] = useState('')
  const submit = (): void => {
    if (name.trim()) onSubmit(name)
  }
  return (
    <Modal
      title={title}
      onClose={onClose}
      testId="name-prompt"
      width={360}
      footer={
        <>
          <Button onClick={onClose}>Cancel</Button>
          <Button variant="primary" disabled={!name.trim()} data-testid="name-submit" onClick={submit}>
            Create
          </Button>
        </>
      }
    >
      <TextInput
        value={name}
        autoFocus
        placeholder={placeholder}
        data-testid="name-input"
        onChange={(e) => setName(e.target.value)}
        onKeyDown={(e) => {
          if (e.key === 'Enter') submit()
        }}
      />
    </Modal>
  )
}
