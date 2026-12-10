interface AssetArchiveToggleProps {
  checked: boolean
  onChange: (checked: boolean) => void
}

export default function AssetArchiveToggle({
  checked,
  onChange,
}: AssetArchiveToggleProps) {
  return (
    <label
      className="flex min-h-[42px] cursor-pointer items-center gap-2 border-b border-divider bg-page px-[17px] text-[10px] font-[650] text-muted"
    >
      <input
        className="m-0 accent-primary"
        type="checkbox"
        checked={checked}
        onChange={(event) => onChange(event.target.checked)}
      />
      <span>Include Archived</span>
    </label>
  )
}
