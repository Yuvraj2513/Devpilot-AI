// Demo fixture only. There is no running database connection.
export const db = {
  async query(statement) {
    console.log(statement);
    return [];
  }
};
