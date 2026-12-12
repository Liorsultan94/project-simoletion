import { useApp, type Screen } from './store';
import { StatusBar } from './components/StatusBar';
import { Dock } from './components/Dock';
import { EStopBanner, Toasts } from './components/Toasts';
import { ErrorBoundary } from './components/ErrorBoundary';
import { DemoDirector } from './components/Demo';
import { MapScreen } from './screens/MapScreen';
import { FieldScreen } from './screens/FieldScreen';
import { DriveScreen } from './screens/DriveScreen';
import { LogsScreen } from './screens/LogsScreen';
import { ResultsScreen } from './screens/ResultsScreen';
import { SettingsScreen } from './screens/SettingsScreen';

const SCREENS: Record<Screen, () => JSX.Element> = {
  map: MapScreen,
  field: FieldScreen,
  drive: DriveScreen,
  logs: LogsScreen,
  results: ResultsScreen,
  settings: SettingsScreen,
};

export function App() {
  const screen = useApp((s) => s.screen);
  const Current = SCREENS[screen];
  return (
    <div className={`app ${screen === 'map' || screen === 'drive' ? 'immersive' : ''} ${screen === 'map' ? 'on-map' : ''}`}>
      <Dock />
      <StatusBar />
      <main className={`screen screen-${screen}`} key={screen} tabIndex={0}>
        <EStopBanner />
        <ErrorBoundary resetKey={screen}>
          <Current />
        </ErrorBoundary>
      </main>
      <Toasts />
      <DemoDirector />
    </div>
  );
}
