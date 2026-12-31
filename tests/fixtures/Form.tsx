import { useEffect, useState, type ReactNode } from 'react'
import { useController, useForm } from 'react-hook-form'
import { Button, Checkbox, Text, TextInput, View } from 'sinex'

interface Fields {
  name: string
  accepted: boolean
}
const defaults: Fields = { name: '', accepted: false }

function useProfile() {
  const form = useForm<Fields>({ defaultValues: defaults, shouldFocusError: false })
  const name = useController({
    name: 'name',
    control: form.control,
    rules: { validate: (s) => s.trim().length > 0 || 'Enter a name' },
  })
  const accepted = useController({
    name: 'accepted',
    control: form.control,
    rules: { required: 'Confirm first' },
  })
  return { form, name, accepted }
}

/** Manual form. The synthetic host is free to own composition and focus. */
export default function ProfileForm() {
  const { form, name, accepted } = useProfile()
  const [saved, setSaved] = useState('')
  const save = form.handleSubmit((data) => {
    setSaved('Saved ' + data.name.trim())
    form.reset(defaults)
  })
  return (
    <View style={{ padding: 20, gap: 12 }}>
      <TextInput
        label="Display name"
        value={name.field.value}
        onChangeText={name.field.onChange}
        onSubmitEditing={() => void save()}
      />
      {name.fieldState.error && <Text>{name.fieldState.error.message!}</Text>}
      <Checkbox label="Confirm" checked={accepted.field.value} onChange={accepted.field.onChange} />
      {accepted.fieldState.error && <Text>{accepted.fieldState.error.message!}</Text>}
      <Button onPress={() => void save()}>Save</Button>
      {saved && <Text>{saved}</Text>}
    </View>
  )
}

/** Only start the network fixture after exercising real form validation in the host VM. */
export function FormGate({ children }: { children: ReactNode }) {
  const { form, name, accepted } = useProfile()
  const [phase, setPhase] = useState<'start' | 'ready' | 'failed'>('start')
  const { trigger, handleSubmit, reset } = form
  const type = name.field.onChange
  const check = accepted.field.onChange
  useEffect(() => {
    let live = true
    async function run() {
      if (await trigger()) throw Error('empty form accepted')
      type(' 新用户 🌊 ')
      if (await trigger()) throw Error('required checkbox ignored')
      check(true)
      await handleSubmit(
        (data) => {
          if (!data.accepted || data.name.trim() !== '新用户 🌊') throw Error('form values')
          if (live) {
            reset(defaults)
            setPhase('ready')
          }
        },
        () => {
          throw Error('valid form rejected')
        },
      )()
    }
    void run().catch((error) => {
      console.error(error)
      if (live) setPhase('failed')
    })
    return () => {
      live = false
    }
  }, [trigger, handleSubmit, reset, type, check])
  return phase === 'ready' ? (
    children
  ) : (
    <Text>{phase === 'failed' ? 'Probe failed' : 'Checking form'}</Text>
  )
}
