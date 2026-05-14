import React from 'react';
import { BrowserRouter, Routes, Route } from 'react-router-dom';
import MissionControl from './MissionControl';
import LandDiscoveryAgent from './LandDiscoveryAgent';
import GridMappingEngine from './GridMappingEngine';
import OwnershipVerificationAgent from './OwnershipVerificationAgent';


function App() {
    return (
        <BrowserRouter>
            <Routes>
                <Route path="/" element={<MissionControl />} />
                <Route path="/land-discovery" element={<LandDiscoveryAgent />} />
                <Route path="/grid-mapping" element={<GridMappingEngine />} />
                <Route path="/ownership-verification" element={<OwnershipVerificationAgent />} />
            </Routes>
        </BrowserRouter>
    );
}

export default App;
