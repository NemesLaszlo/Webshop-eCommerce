export interface JobLeaseDocument {
  _id: string
  owner: string
  until: Date
}
