export const TEXT_SIZE_STORAGE_KEY = 'workdesk-text-size'
export const DEFAULT_PERCENT = 100
export const SMALLEST_PERCENT = 80
export const LARGEST_PERCENT = 200

export const APPLY_SAVED_TEXT_SIZE_SCRIPT = `try{var p=Number(localStorage.getItem(${JSON.stringify(TEXT_SIZE_STORAGE_KEY)}));if(p>=${SMALLEST_PERCENT}&&p<=${LARGEST_PERCENT})document.documentElement.style.fontSize=p+'%'}catch(e){}`
