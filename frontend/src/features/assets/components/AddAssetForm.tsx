import { useEffect, useState, type FormEvent } from 'react'
import { Link, useNavigate } from 'react-router'
import {
  AssetLookupError,
  createAsset,
  createCertification,
  createCategory,
  createEquipmentType,
  fetchCategories,
  fetchCertifications,
  fetchEquipmentTypes,
  updateEquipmentTypeCertifications,
  type CategoryOption,
  type AssetRecord,
  type CertificationOption,
  type EquipmentTypeOption,
} from '../api'
import './AddAssetForm.css'

// Dropdown value for the "+ Create New …" options.
const createNew = '__new__'

interface AddAssetFormProps {
  onCancel?: () => void
  onCreated?: (asset: AssetRecord) => void
  onSubmittingChange?: (isSubmitting: boolean) => void
  isModal?: boolean
}

function getErrorMessage(error: unknown, action = 'add assets'): string {
  if (error instanceof AssetLookupError && error.status === 403) {
    if (error.message.toLowerCase().includes('csrf')) {
      return 'The request could not be verified. Refresh the page and try again.'
    }
    return `Your account does not have permission to ${action}.`
  }
  if (error instanceof AssetLookupError) {
    return error.message
  }
  return 'Could not connect to equipment records. Please try again.'
}

export default function AddAssetForm({
  onCancel,
  onCreated,
  onSubmittingChange,
  isModal = false,
}: AddAssetFormProps) {
  const navigate = useNavigate()
  const [assetIdentifier, setAssetIdentifier] = useState('')
  const [name, setName] = useState('')
  const [categoryId, setCategoryId] = useState('')
  const [equipmentTypeId, setEquipmentTypeId] = useState('')
  const [acquisitionDate, setAcquisitionDate] = useState('')
  const [newCategoryName, setNewCategoryName] = useState('')
  const [newTypeName, setNewTypeName] = useState('')
  const [categories, setCategories] = useState<CategoryOption[]>([])
  const [equipmentTypes, setEquipmentTypes] = useState<EquipmentTypeOption[]>([])
  const [certifications, setCertifications] = useState<CertificationOption[]>([])
  const [selectedCertificationIds, setSelectedCertificationIds] = useState<number[]>([])
  const [savedCertificationIds, setSavedCertificationIds] = useState<number[]>([])
  const [newCertificationName, setNewCertificationName] = useState('')
  const [isLoadingCertifications, setIsLoadingCertifications] = useState(true)
  const [isCreatingCertification, setIsCreatingCertification] = useState(false)
  const [isSavingRequirements, setIsSavingRequirements] = useState(false)
  const [certificationError, setCertificationError] = useState('')
  const [certificationSuccess, setCertificationSuccess] = useState('')
  const [isLoadingCategories, setIsLoadingCategories] = useState(true)
  const [isLoadingTypes, setIsLoadingTypes] = useState(false)
  const [isSubmitting, setIsSubmitting] = useState(false)
  const [error, setError] = useState('')
  const [successMessage, setSuccessMessage] = useState('')
  const isCreatingCategory = categoryId === createNew
  // A new category has no equipment types yet, so it always needs a new one too.
  const isCreatingType = isCreatingCategory || equipmentTypeId === createNew
  const hasUnsavedRequirements =
    !isCreatingType
    && (
      selectedCertificationIds.length !== savedCertificationIds.length
      || selectedCertificationIds.some((id) => !savedCertificationIds.includes(id))
    )

  useEffect(() => {
    let isCurrent = true
    fetchCategories()
      .then((items) => {
        if (isCurrent) setCategories(items)
      })
      .catch((loadError: unknown) => {
        if (isCurrent) setError(getErrorMessage(loadError))
      })
      .finally(() => {
        if (isCurrent) setIsLoadingCategories(false)
      })

    return () => {
      isCurrent = false
    }
  }, [])

  useEffect(() => {
    let isCurrent = true
    fetchCertifications()
      .then((items) => {
        if (isCurrent) setCertifications(items)
      })
      .catch((loadError: unknown) => {
        if (isCurrent) setCertificationError(getErrorMessage(loadError))
      })
      .finally(() => {
        if (isCurrent) setIsLoadingCertifications(false)
      })

    return () => {
      isCurrent = false
    }
  }, [])

  useEffect(() => {
    if (!categoryId || categoryId === createNew) {
      return
    }

    let isCurrent = true
    fetchEquipmentTypes(Number(categoryId))
      .then((items) => {
        if (isCurrent) setEquipmentTypes(items)
      })
      .catch((loadError: unknown) => {
        if (isCurrent) setError(getErrorMessage(loadError))
      })
      .finally(() => {
        if (isCurrent) setIsLoadingTypes(false)
      })

    return () => {
      isCurrent = false
    }
  }, [categoryId])

  function chooseEquipmentType(nextTypeId: string) {
    setEquipmentTypeId(nextTypeId)
    setCertificationError('')
    setCertificationSuccess('')

    const equipmentType = equipmentTypes.find(
      (item) => item.type_id === Number(nextTypeId),
    )
    const requiredIds =
      equipmentType?.required_certifications?.map((certification) => certification.certification_id) ?? []
    setSelectedCertificationIds(requiredIds)
    setSavedCertificationIds(requiredIds)
  }

  async function handleCreateCertification() {
    const trimmedName = newCertificationName.trim()
    if (!trimmedName) {
      setCertificationError('Enter a certification name.')
      return
    }

    setCertificationError('')
    setCertificationSuccess('')
    setIsCreatingCertification(true)
    try {
      const certification = await createCertification(trimmedName)
      setCertifications((current) =>
        [...current, certification].sort((a, b) => a.name.localeCompare(b.name)),
      )
      setSelectedCertificationIds((current) =>
        current.includes(certification.certification_id)
          ? current
          : [...current, certification.certification_id],
      )
      setNewCertificationName('')
      setCertificationSuccess(`${certification.name} was added to the certification list.`)
    } catch (createError: unknown) {
      setCertificationError(getErrorMessage(createError, 'manage certifications'))
    } finally {
      setIsCreatingCertification(false)
    }
  }

  async function handleSaveRequirements() {
    if (!equipmentTypeId || isCreatingType) return

    setCertificationError('')
    setCertificationSuccess('')
    setIsSavingRequirements(true)
    try {
      const updatedType = await updateEquipmentTypeCertifications(
        Number(equipmentTypeId),
        selectedCertificationIds,
      )
      setEquipmentTypes((current) =>
        current.map((item) => item.type_id === updatedType.type_id ? updatedType : item),
      )
      const updatedIds =
        updatedType.required_certifications?.map((certification) => certification.certification_id) ?? []
      setSelectedCertificationIds(updatedIds)
      setSavedCertificationIds(updatedIds)
      setCertificationSuccess(`Requirements for ${updatedType.name} were saved.`)
    } catch (updateError: unknown) {
      setCertificationError(getErrorMessage(updateError, 'manage certifications'))
    } finally {
      setIsSavingRequirements(false)
    }
  }

  async function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    setError('')
    setSuccessMessage('')

    const hasCategory = isCreatingCategory ? newCategoryName.trim() : categoryId
    const hasType = isCreatingType ? newTypeName.trim() : equipmentTypeId
    if (!assetIdentifier.trim() || !name.trim() || !hasCategory || !hasType) {
      setError('Please complete all required fields.')
      return
    }

    setIsSubmitting(true)
    onSubmittingChange?.(true)
    try {
      // Create the new category and type first. Each one is selected as soon as it exists,
      // so if a later step fails, trying again reuses it instead of creating a duplicate.
      let selectedCategoryId = Number(categoryId)
      if (isCreatingCategory) {
        const category = await createCategory(newCategoryName.trim())
        selectedCategoryId = category.category_id
        setCategories((current) => [...current, category])
        setCategoryId(String(category.category_id))
        setNewCategoryName('')
      }
      let selectedTypeId = Number(equipmentTypeId)
      if (isCreatingType) {
        const equipmentType = await createEquipmentType(newTypeName.trim(), selectedCategoryId)
        selectedTypeId = equipmentType.type_id
        setEquipmentTypes((current) => [...current, equipmentType])
        setEquipmentTypeId(String(equipmentType.type_id))
        setNewTypeName('')
        if (selectedCertificationIds.length > 0) {
          const updatedType = await updateEquipmentTypeCertifications(
            equipmentType.type_id,
            selectedCertificationIds,
          )
          setEquipmentTypes((current) =>
            current.map((item) => item.type_id === updatedType.type_id ? updatedType : item),
          )
          const updatedIds =
            updatedType.required_certifications?.map((certification) => certification.certification_id) ?? []
          setSelectedCertificationIds(updatedIds)
          setSavedCertificationIds(updatedIds)
        } else {
          setSavedCertificationIds([])
        }
      }

      const asset = await createAsset({
        asset_identifier: assetIdentifier.trim(),
        name: name.trim(),
        equipment_type_id: selectedTypeId,
        acquisition_date: acquisitionDate || null,
      })
      if (onCreated) {
        onCreated(asset)
        return
      }
      setSuccessMessage(`Asset ${asset.asset_identifier} was added successfully.`)
      setAssetIdentifier('')
      setName('')
      setCategoryId('')
      setEquipmentTypeId('')
      setEquipmentTypes([])
      setAcquisitionDate('')
      setNewCategoryName('')
      setNewTypeName('')
    } catch (submitError: unknown) {
      setError(getErrorMessage(submitError))
    } finally {
      setIsSubmitting(false)
      onSubmittingChange?.(false)
    }
  }

  return (
    <section className={`add-asset${isModal ? ' add-asset--modal' : ''}`} aria-labelledby="add-asset-title">
      <header className="add-asset__header">
        <div>
          <p className="add-asset__eyebrow">New record</p>
          {isModal
            ? <h2 id="add-asset-title">Add Asset</h2>
            : <h1 id="add-asset-title">Add New Asset</h1>}
          <p className="add-asset__description">
            Enter the details below to register an equipment asset.
          </p>
        </div>
        {isModal && onCancel && (
          <button
            className="add-asset__close"
            type="button"
            aria-label="Close add asset dialog"
            disabled={isSubmitting}
            onClick={onCancel}
          >×</button>
        )}
      </header>

      <form className="add-asset__form" onSubmit={handleSubmit} noValidate>
        <div className="add-asset__grid">
          <div className="add-asset__field">
            <label htmlFor="asset-id">Asset ID <span>*</span></label>
            <input
              id="asset-id"
              name="asset_identifier"
              value={assetIdentifier}
              onChange={(event) => setAssetIdentifier(event.target.value)}
              placeholder="e.g. ECE-001"
              maxLength={100}
              autoFocus={isModal}
              required
            />
          </div>

          <div className="add-asset__field">
            <label htmlFor="asset-name">Asset name <span>*</span></label>
            <input
              id="asset-name"
              name="name"
              value={name}
              onChange={(event) => setName(event.target.value)}
              placeholder="e.g. Digital Multimeter"
              maxLength={255}
              required
            />
          </div>

          <div className="add-asset__field">
            <label htmlFor="asset-category">Category <span>*</span></label>
            <select
              id="asset-category"
              name="category_id"
              value={categoryId}
              onChange={(event) => {
                const nextCategoryId = event.target.value
                setCategoryId(nextCategoryId)
                setEquipmentTypes([])
                setEquipmentTypeId('')
                setSelectedCertificationIds([])
                setSavedCertificationIds([])
                setCertificationError('')
                setCertificationSuccess('')
                setIsLoadingTypes(Boolean(nextCategoryId) && nextCategoryId !== createNew)
                setError('')
              }}
              disabled={isLoadingCategories}
              required
            >
              <option value="">
                {isLoadingCategories ? 'Loading categories…' : 'Select a category'}
              </option>
              {categories.map((category) => (
                <option key={category.category_id} value={category.category_id}>
                  {category.name}
                </option>
              ))}
              <option value={createNew}>+ Create New Category</option>
            </select>
          </div>

          {isCreatingCategory && (
            <div className="add-asset__field">
              <label htmlFor="new-category-name">Category name <span>*</span></label>
              <input
                id="new-category-name"
                name="new_category_name"
                value={newCategoryName}
                onChange={(event) => {
                  setNewCategoryName(event.target.value)
                  setError('')
                }}
                placeholder="e.g. Test Equipment"
                maxLength={255}
                required
              />
            </div>
          )}

          {!isCreatingCategory && (
            <div className="add-asset__field">
              <label htmlFor="equipment-type">Equipment type <span>*</span></label>
              <select
                id="equipment-type"
                name="equipment_type_id"
                value={equipmentTypeId}
                onChange={(event) => {
                  chooseEquipmentType(event.target.value)
                  setError('')
                }}
                disabled={!categoryId || isLoadingTypes}
                required
              >
                <option value="">
                  {!categoryId
                    ? 'Select a category first'
                    : isLoadingTypes
                      ? 'Loading equipment types…'
                      : 'Select an equipment type'}
                </option>
                {equipmentTypes.map((equipmentType) => (
                  <option key={equipmentType.type_id} value={equipmentType.type_id}>
                    {equipmentType.name}
                  </option>
                ))}
                {categoryId && !isLoadingTypes && (
                  <option value={createNew}>+ Create New Equipment Type</option>
                )}
              </select>
            </div>
          )}

          {isCreatingType && (
            <div className="add-asset__field">
              <label htmlFor="new-type-name">Equipment type name <span>*</span></label>
              <input
                id="new-type-name"
                name="new_equipment_type_name"
                value={newTypeName}
                onChange={(event) => {
                  setNewTypeName(event.target.value)
                  setError('')
                }}
                placeholder="e.g. Digital Multimeter"
                maxLength={255}
                required
              />
            </div>
          )}

          <section className="add-asset__field add-asset__certifications" aria-labelledby="certification-catalog-title">
            <h3 id="certification-catalog-title">Certification catalog</h3>
            <p>Certifications available for equipment workflows.</p>
            {isLoadingCertifications ? (
              <p role="status">Loading certifications…</p>
            ) : certifications.length === 0 ? (
              <p>No certifications have been created yet.</p>
            ) : (
              <div className="add-asset__certification-list">
                {certifications.map((certification) => (
                  <span
                    key={certification.certification_id}
                    className="add-asset__certification-name"
                  >
                    {certification.name}
                  </span>
                ))}
              </div>
            )}
            <div className="add-asset__certification-create">
              <label htmlFor="new-certification-name">Add certification</label>
              <div>
                <input
                  id="new-certification-name"
                  value={newCertificationName}
                  onChange={(event) => {
                    setNewCertificationName(event.target.value)
                    setCertificationError('')
                  }}
                  maxLength={255}
                  placeholder="e.g. WHMIS"
                />
                <button
                  className="add-asset__button add-asset__button--secondary"
                  type="button"
                  disabled={isCreatingCertification || isLoadingCertifications}
                  onClick={handleCreateCertification}
                >
                  {isCreatingCertification ? 'Adding…' : 'Add certification'}
                </button>
              </div>
            </div>
            {certificationError && <p className="add-asset__message add-asset__message--error" role="alert">{certificationError}</p>}
            {certificationSuccess && <p className="add-asset__message add-asset__message--success" role="status">{certificationSuccess}</p>}
          </section>

          {(isCreatingType || equipmentTypeId) && (
            <section
              className="add-asset__field add-asset__certifications"
              aria-labelledby="required-certifications-title"
            >
              <h3 id="required-certifications-title">Required certifications</h3>
              <p>These qualifications will be required for every asset of this equipment type.</p>
              {isLoadingCertifications ? (
                <p role="status">Loading certifications…</p>
              ) : certifications.length === 0 ? (
                <p>No certifications have been created yet.</p>
              ) : (
                <div className="add-asset__certification-list">
                  {certifications.map((certification) => (
                    <label key={certification.certification_id}>
                      <input
                        type="checkbox"
                        checked={selectedCertificationIds.includes(certification.certification_id)}
                        onChange={(event) => {
                          setSelectedCertificationIds((current) =>
                            event.target.checked
                              ? [...current, certification.certification_id]
                              : current.filter((id) => id !== certification.certification_id),
                          )
                          setCertificationError('')
                          setCertificationSuccess('')
                        }}
                      />
                      {certification.name}
                    </label>
                  ))}
                </div>
              )}
              {hasUnsavedRequirements && (
                <div className="add-asset__requirements-actions">
                  <p role="status">Save requirement changes before adding the asset.</p>
                  <button
                    className="add-asset__button add-asset__button--secondary"
                    type="button"
                    disabled={isSavingRequirements}
                    onClick={handleSaveRequirements}
                  >
                    {isSavingRequirements ? 'Saving…' : 'Save requirements'}
                  </button>
                </div>
              )}
            </section>
          )}

          <div className="add-asset__field">
            <label htmlFor="acquisition-date">Acquisition date</label>
            <input
              id="acquisition-date"
              name="acquisition_date"
              type="date"
              value={acquisitionDate}
              onChange={(event) => setAcquisitionDate(event.target.value)}
            />
          </div>
        </div>

        <p className="add-asset__required">
          * Required fields. New assets start with Available status.
        </p>
        {!isLoadingCategories && categories.length === 0 && !error && (
          <p className="add-asset__message add-asset__message--error" role="status">
            No categories yet. Choose “+ Create New Category” to add the first one.
          </p>
        )}
        {categoryId && !isCreatingCategory && !isLoadingTypes && equipmentTypes.length === 0 && !error && (
          <p className="add-asset__message" role="status">
            This category has no equipment types yet. Choose “+ Create New Equipment Type”.
          </p>
        )}
        {error && <p className="add-asset__message add-asset__message--error" role="alert">{error}</p>}
        {successMessage && (
          <p className="add-asset__message add-asset__message--success" role="status">
            {successMessage} <Link to="/assets">View assets</Link>
          </p>
        )}

        <div className="add-asset__actions">
          {onCancel ? (
            <button
              className="add-asset__button add-asset__button--secondary"
              type="button"
              disabled={isSubmitting}
              onClick={onCancel}
            >
              Cancel
            </button>
          ) : (
            <button
              className="add-asset__button add-asset__button--secondary"
              type="button"
              disabled={isSubmitting}
              onClick={() => navigate('/assets')}
            >
              Cancel
            </button>
          )}
          <button
            className="add-asset__button add-asset__button--primary"
            type="submit"
            disabled={
              isSubmitting
              || isLoadingCategories
              || isSavingRequirements
              || hasUnsavedRequirements
            }
          >
            {isSubmitting ? 'Saving…' : isModal ? 'Save Asset' : 'Submit Asset'}
          </button>
        </div>
      </form>
    </section>
  )
}
