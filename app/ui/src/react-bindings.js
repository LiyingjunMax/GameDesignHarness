// React ships as CommonJS. Bind frequent named imports once so the desktop
// bundle can minify calls instead of repeating (0, React.createElement).
import React from 'react'

export * from 'react'
export default React
export const {
  createElement, Fragment, Suspense, memo, useCallback, useContext, useEffect,
  useLayoutEffect, useMemo, useRef, useState, useSyncExternalStore,
} = React
