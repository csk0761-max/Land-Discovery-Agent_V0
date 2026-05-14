import os

from crewai import LLM
from crewai import Agent, Crew, Process, Task
from crewai.project import CrewBase, agent, crew, task
from crewai_tools import (
	ScrapeWebsiteTool,
	SerperDevTool,
	FileReadTool
)






@CrewBase
class TargetGssSolarConnectionFeasibilityAnalyzerCrew:
    """TargetGssSolarConnectionFeasibilityAnalyzer crew"""

    
    @agent
    def target_gss_data_specialist(self) -> Agent:
        
        
        return Agent(
            config=self.agents_config["target_gss_data_specialist"],
            
            
            tools=[				ScrapeWebsiteTool(),
				SerperDevTool()],
            reasoning=False,
            max_reasoning_attempts=None,
            inject_date=True,
            allow_delegation=False,
            max_iter=25,
            max_rpm=None,
            
            
            max_execution_time=None,
            llm=LLM(
                model="gemini/gemini-flash-latest",
                
                
            ),
            
        )
        
    
    @agent
    def gss_evacuation_analysis_expert(self) -> Agent:
        
        
        return Agent(
            config=self.agents_config["gss_evacuation_analysis_expert"],
            
            
            tools=[				FileReadTool()],
            reasoning=False,
            max_reasoning_attempts=None,
            inject_date=True,
            allow_delegation=False,
            max_iter=25,
            max_rpm=None,
            
            
            max_execution_time=None,
            llm=LLM(
                model="gemini/gemini-flash-latest",
                
                
            ),
            
        )
        
    
    @agent
    def gss_connection_feasibility_expert(self) -> Agent:
        
        
        return Agent(
            config=self.agents_config["gss_connection_feasibility_expert"],
            
            
            tools=[				SerperDevTool()],
            reasoning=False,
            max_reasoning_attempts=None,
            inject_date=True,
            allow_delegation=False,
            max_iter=25,
            max_rpm=None,
            
            
            max_execution_time=None,
            llm=LLM(
                model="gemini/gemini-flash-latest",
                
                
            ),
            
        )
        
    
    @agent
    def gss_infrastructure_development_tracker(self) -> Agent:
        
        
        return Agent(
            config=self.agents_config["gss_infrastructure_development_tracker"],
            
            
            tools=[				ScrapeWebsiteTool(),
				SerperDevTool()],
            reasoning=False,
            max_reasoning_attempts=None,
            inject_date=True,
            allow_delegation=False,
            max_iter=25,
            max_rpm=None,
            
            
            max_execution_time=None,
            llm=LLM(
                model="gemini/gemini-flash-latest",
                
                
            ),
            
        )
        
    

    
    @task
    def extract_target_gss_technical_data(self) -> Task:
        return Task(
            config=self.tasks_config["extract_target_gss_technical_data"],
            markdown=False,
            
            
        )
    
    @task
    def track_gss_infrastructure_development(self) -> Task:
        return Task(
            config=self.tasks_config["track_gss_infrastructure_development"],
            markdown=False,
            
            
        )
    
    @task
    def analyze_gss_evacuation_capacity(self) -> Task:
        return Task(
            config=self.tasks_config["analyze_gss_evacuation_capacity"],
            markdown=False,
            
            
        )
    
    @task
    def gss_connection_feasibility_decision(self) -> Task:
        return Task(
            config=self.tasks_config["gss_connection_feasibility_decision"],
            markdown=False,
            
            
        )
    

    @crew
    def crew(self) -> Crew:
        """Creates the TargetGssSolarConnectionFeasibilityAnalyzer crew"""

        return Crew(
            agents=self.agents,  # Automatically created by the @agent decorator
            tasks=self.tasks,  # Automatically created by the @task decorator
            process=Process.sequential,
            verbose=True,

            
        )


