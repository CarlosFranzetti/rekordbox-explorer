import { useMemo } from 'react';
import { useRekordbox } from '@/hooks/useRekordbox';
import { LandingScreen } from '@/components/LandingScreen';
import { LibraryView } from '@/components/LibraryView';

const Index = () => {
  const {
    status,
    directoryPath,
    fileEntries,
    selectedPlaylist,
    searchQuery,
    sortColumn,
    sortDirection,
    selectFolder,
    performFullScan,
    navigateToDirectory,
    navigateUp,
    loadFileEntries,
    reset,
    setSelectedPlaylist,
    setSearchQuery,
    getFilteredTracks,
    handleSort,
    fileInputRef,
    handleFileInput,
    triggerFileInput,
    folderInputRef,
    handleFolderInput,
    browseFolder,
    browseWholeFolder,
    picking,
    stopWaiting,
    browseCurrentFolder,
    browseFilesInputRef,
    handleBrowseFilesInput,
    looseAudio,
    addAudioFiles,
    rootHandle,
    reloadLibrary,
    openRescuedLibrary
  } = useRekordbox();

  // The same array until the list really changes. A fresh one on every render
  // made the table redraw, and jump back to its top, whenever anything else
  // in the app changed — adding an audio file, for one.
  const filteredTracks = useMemo(() => getFilteredTracks(), [getFilteredTracks]);

  // Show library view when database is loaded
  if (status.type === 'valid') {
    return (
      <LibraryView
        database={status.database}
        libraries={status.libraries}
        drive={status.drive}
        filesOnly={status.filesOnly}
        rootHandle={rootHandle}
        looseAudio={looseAudio}
        onAddAudio={addAudioFiles}
        selectedPlaylist={selectedPlaylist}
        onSelectPlaylist={setSelectedPlaylist}
        searchQuery={searchQuery}
        onSearchChange={setSearchQuery}
        sortColumn={sortColumn}
        sortDirection={sortDirection}
        onSort={handleSort}
        filteredTracks={filteredTracks}
        fileEntries={fileEntries}
        directoryPath={directoryPath}
        onNavigateToDirectory={navigateToDirectory}
        onNavigateUp={navigateUp}
        onLoadFileEntries={loadFileEntries}
        onReset={reset}
        onReloadLibrary={reloadLibrary}
      />
    );
  }

  // Show landing screen for all other states
  return (
    <LandingScreen
      status={status}
      onSelectFolder={selectFolder}
      onFullScan={performFullScan}
      onReset={reset}
      onSelectFile={triggerFileInput}
      fileInputRef={fileInputRef}
      onFileInput={handleFileInput}
      folderInputRef={folderInputRef}
      onFolderInput={handleFolderInput}
      onBrowseFolder={browseFolder}
      onBrowseWholeFolder={browseWholeFolder}
      picking={picking}
      onStopWaiting={stopWaiting}
      browseFilesInputRef={browseFilesInputRef}
      onBrowseFilesInput={handleBrowseFilesInput}
      onBrowseCurrentFolder={rootHandle ? browseCurrentFolder : undefined}
      rootHandle={rootHandle}
      onReloadLibrary={reloadLibrary}
      onOpenRescued={openRescuedLibrary}
    />
  );
};

export default Index;