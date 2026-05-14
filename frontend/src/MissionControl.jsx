import React from 'react';
import { Link } from 'react-router-dom';
import Logo from './Logo';
import { Map, Bot, Zap, Building, ArrowRight, Activity, Radar, MapPinned, FileCheck } from 'lucide-react';
import './MissionControl.css';

export default function MissionControl() {
    const agents = [
        {
            id: 'land-discovery',
            title: 'Land Discovery Agent',
            description: 'Real-time GIS intelligence and AI feasibility assessment for renewable energy using live Earth Engine data.',
            icon: <Map className="agent-icon" size={32} />,
            status: 'active',
            tag: 'Parcel due diligence',
            readiness: 'Live workflow',
            link: '/land-discovery'
        },
        {
            id: 'grid-mapping-engine',
            title: 'Grid Mapping Engine',
            description: 'Feed data to AI to read and learn GSS locations, capacity and evacuation voltage, and line routes.',
            icon: <Zap className="agent-icon" size={32} />,
            status: 'active',
            tag: 'Transmission planning',
            readiness: 'Network mapping',
            link: '/grid-mapping'
        },

        {
            id: 'ownership-verification',
            title: 'Ownership Verification Agent',
            description: 'Verify land ownership effectively against local registry records and portal data.',
            icon: <FileCheck className="agent-icon" size={32} />,
            status: 'active',
            tag: 'Ownership verification',
            readiness: 'Live workflow',
            link: '/ownership-verification'
        },
        {
            id: 'custom-builder',
            title: 'Agent Builder',
            description: 'Construct your own specialized agents tailored for your specific organizational workflows.',
            icon: <Bot className="agent-icon" size={32} />,
            status: 'coming-soon',
            tag: 'Workflow design',
            readiness: 'Roadmap',
            link: '#'
        }
    ];

    const stats = [
        { label: 'Active agents', value: '3', icon: <Activity size={18} /> },
        { label: 'Planning surfaces', value: 'GIS + AI', icon: <Radar size={18} /> },
        { label: 'Primary use case', value: 'Renewables siting', icon: <MapPinned size={18} /> },
    ];

    return (
        <div className="mission-control-container">
            <header className="mc-header">
                <div className="mc-hero-card">
                    <div className="mc-brand">
                        <Logo width="160px" />
                        <span className="mc-kicker">Operations console for land, grid, and diligence workflows</span>
                    </div>
                    <div className="mc-hero-copy">
                        <h1 className="mc-title">Mission Control Hub</h1>
                        <p className="mc-subtitle">Launch the right analyst flow, move from raw geospatial inputs to decision-ready outputs, and keep the active tools front and center.</p>
                    </div>
                    <div className="mc-stats-grid">
                        {stats.map((stat) => (
                            <div key={stat.label} className="mc-stat-card">
                                <div className="mc-stat-icon">{stat.icon}</div>
                                <div>
                                    <div className="mc-stat-value">{stat.value}</div>
                                    <div className="mc-stat-label">{stat.label}</div>
                                </div>
                            </div>
                        ))}
                    </div>
                </div>
            </header>

            <div className="agents-grid">
                {agents.map((agent) => (
                    <div key={agent.id} className={`agent-card ${agent.status}`}>
                        <div className="agent-card-header">
                            <div className="icon-wrapper">
                                {agent.icon}
                            </div>
                            {agent.status === 'coming-soon' && (
                                <span className="badge-coming-soon">Coming Soon</span>
                            )}
                            {agent.status === 'active' && (
                                <span className="badge-active">
                                    <div className="pulsating-dot" />
                                    Online
                                </span>
                            )}
                        </div>

                        <div className="agent-card-meta">
                            <span className="agent-tag">{agent.tag}</span>
                            <span className="agent-readiness">{agent.readiness}</span>
                        </div>

                        <h3 className="agent-card-title">{agent.title}</h3>
                        <p className="agent-card-desc">{agent.description}</p>

                        <div className="agent-card-footer">
                            {agent.status === 'active' ? (
                                <Link to={agent.link} className="agent-btn active-btn">
                                    Launch Agent <ArrowRight size={16} />
                                </Link>
                            ) : (
                                <button className="agent-btn disabled-btn" disabled>
                                    In Development
                                </button>
                            )}
                        </div>
                    </div>
                ))}
            </div>
        </div>
    );
}
