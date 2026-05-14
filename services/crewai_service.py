import logging
import os

def run_target_gss_feasibility_crew(gss_name: str, gss_coordinates: str, solar_capacity: str) -> dict:
    """
    Kicks off the CrewAI crew to assess solar project connection feasibility for a specific GSS.
    """
    logging.info(f"Starting Target GSS Feasibility Crew for {gss_name} ({gss_coordinates}) with {solar_capacity} MW capacity")
    
    try:
        from services.target_gss_analyzer.crew import (
            TargetGssSolarConnectionFeasibilityAnalyzerCrew,
        )

        inputs = {
            'gss_name': gss_name,
            'gss_coordinates': gss_coordinates,
            'solar_capacity': solar_capacity
        }
        
        # Initialize the crew and kickoff
        crew_instance = TargetGssSolarConnectionFeasibilityAnalyzerCrew().crew()
        result = crew_instance.kickoff(inputs=inputs)
        
        return {
            "success": True,
            "report": str(result),
            "gss_name": gss_name,
            "solar_capacity": solar_capacity
        }
    except Exception as e:
        logging.error(f"Error running Target GSS Feasibility Crew: {e}")
        return {
            "success": False,
            "error": str(e)
        }

