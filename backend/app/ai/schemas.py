"""What the AI must return when it reads a document.

These schemas are provider-neutral: Gemini today, any other model later, same shape.
"""

from enum import Enum

from pydantic import BaseModel, Field


class Category(str, Enum):
    bill = "bill"
    warranty = "warranty"
    insurance = "insurance"
    identity = "identity"
    vehicle = "vehicle"
    property = "property"
    bank = "bank"
    education = "education"
    work = "work"
    prescription = "prescription"
    lab_report = "lab_report"
    medical_other = "medical_other"
    other = "other"


class LabValue(BaseModel):
    test_name: str
    value: str
    unit: str | None = None
    normal_range: str | None = Field(None, description="Exactly as printed on the report")


class Medicine(BaseModel):
    name: str
    dose: str | None = None
    timing: str | None = Field(None, description="e.g. 1-0-1, after food")
    duration: str | None = None


class ExtractedDocument(BaseModel):
    category: Category
    title: str = Field(description="Short human title, e.g. 'Samsung fridge warranty'")
    person_name: str | None = Field(None, description="Whose document this is, if printed")
    issuer: str | None = Field(None, description="Shop, lab, hospital, insurer or authority")
    document_date: str | None = Field(None, description="YYYY-MM-DD")
    expiry_date: str | None = Field(None, description="YYYY-MM-DD, warranty/policy/validity end")
    amount: float | None = Field(None, description="Total amount in INR, if any")
    summary: str = Field(description="One or two plain-English sentences")
    lab_values: list[LabValue] = []
    medicines: list[Medicine] = []
    full_text: str = Field(description="All readable text on the document")
    language: str = Field("English", description="Main language printed on the document, e.g. Hindi, English, Marathi")
    keywords: str = Field(
        "",
        description="Search words: what it is and key names in English, in Devanagari, and in Hinglish spelling",
    )
    folder_rule: str | None = Field(
        None,
        description="Null unless the user's FILING RULES are listed; then the id of the one rule this document clearly fits, else null",
    )


class AnswerFact(BaseModel):
    label: str = Field(description="Short name of the detail, e.g. 'IFSC code', 'Branch address', 'Registration time'")
    value: str = Field(description="The detail exactly as printed in the document")


class AnswerChoice(BaseModel):
    label: str = Field(description="Short button text naming one document, e.g. 'SBI · Orai City'")
    question: str = Field(description="The full question to ask if this is picked")


class FilingRuleAsk(BaseModel):
    folder: str = Field(description="The folder's name as the user said it (match one of their folders if it is close)")
    what: str = Field(description="Which documents should go there, in a few words, e.g. 'Loan papers: NOCs, loan statements, sanction letters'")


class Answer(BaseModel):
    remember: bool = Field(
        False,
        description="true when the message TELLS a fact to save (e.g. 'my blood group is B+', 'papa's PAN is ...') "
        "or asks to be reminded of something; false for questions",
    )
    answer: str = Field(description="1-3 plain sentences. No markdown, no asterisks, no bullet symbols.")
    facts: list[AnswerFact] = Field(default_factory=list)
    choices: list[AnswerChoice] = Field(default_factory=list)
    doc_ids: list[str] = Field(default_factory=list, description="ids of the documents the answer used")
    filing_rule: FilingRuleAsk | None = Field(
        None,
        description="Only when the user asks that documents of some kind go into one of their folders automatically from now on",
    )


class NoteEmergency(BaseModel):
    """Only the emergency-card fields the note actually states."""

    blood_group: str | None = Field(None, description="e.g. B+, O-, AB+")
    allergies: str | None = None
    conditions: str | None = Field(None, description="Long-term conditions, e.g. diabetes")
    medicines: str | None = Field(None, description="Regular medicines")
    doctor: str | None = Field(None, description="Family doctor name and phone")
    contact_name: str | None = Field(None, description="Emergency contact name")
    contact_phone: str | None = Field(None, description="Emergency contact phone")


class FiledNote(BaseModel):
    """Something the user told CareKagaz to keep, filed like a document."""

    category: Category = Field(description="Where it belongs: blood group/allergy -> medical_other, PAN/Aadhaar -> identity, account -> bank, etc.")
    title: str = Field(description="Short title, e.g. 'Blood group', 'Papa's PAN number', 'Wi-Fi password'")
    person: str | None = Field(None, description="Whose it is as said: 'me', a relation like 'father', or a name")
    summary: str = Field(description="One plain sentence saying what was noted, in English")
    details: list[AnswerFact] = Field(default_factory=list, description="Each fact as label + value, exactly as told")
    emergency: NoteEmergency | None = Field(None, description="Only when the note states an emergency-card detail")
    expiry_date: str | None = Field(None, description="YYYY-MM-DD if the thing has an end/renewal date")
    remind_on: str | None = Field(None, description="YYYY-MM-DD only when the user asks to be reminded")
    remind_time: str | None = Field(None, description="HH:MM 24h, only if the user gave a time")
    confirmation: str = Field(description="One short friendly sentence in the requested language saying what was saved and where")
