/**
 * Lightweight AWS DynamoDB client using direct API calls
 * Based on ts-cloud patterns - swap to ts-cloud when published
 */

import * as crypto from 'node:crypto'

interface AWSCredentials {
  accessKeyId: string
  secretAccessKey: string
  sessionToken?: string
}

export interface AttributeValue {
  S?: string
  N?: string
  B?: string
  SS?: string[]
  NS?: string[]
  BS?: string[]
  M?: Record<string, AttributeValue>
  L?: AttributeValue[]
  NULL?: boolean
  BOOL?: boolean
}

export interface KeySchemaElement {
  AttributeName: string
  KeyType: 'HASH' | 'RANGE'
}

export interface AttributeDefinition {
  AttributeName: string
  AttributeType: 'S' | 'N' | 'B'
}

/**
 * DynamoDB client for direct API calls
 */
export class DynamoDBClient {
  private region: string
  private signingKeyCache: { dateStamp: string, secretKey: string, key: Buffer } | null = null

  constructor(region = 'us-east-1') {
    this.region = region
  }

  private getSigningKey(secretAccessKey: string, dateStamp: string): Buffer {
    const cached = this.signingKeyCache
    if (cached && cached.dateStamp === dateStamp && cached.secretKey === secretAccessKey) {
      return cached.key
    }
    const kDate = crypto.createHmac('sha256', `AWS4${secretAccessKey}`).update(dateStamp).digest()
    const kRegion = crypto.createHmac('sha256', kDate).update(this.region).digest()
    const kService = crypto.createHmac('sha256', kRegion).update('dynamodb').digest()
    const kSigning = crypto.createHmac('sha256', kService).update('aws4_request').digest()
    this.signingKeyCache = { dateStamp, secretKey: secretAccessKey, key: kSigning }
    return kSigning
  }

  private getCredentials(): AWSCredentials {
    const accessKeyId = process.env.AWS_ACCESS_KEY_ID
    const secretAccessKey = process.env.AWS_SECRET_ACCESS_KEY
    const sessionToken = process.env.AWS_SESSION_TOKEN

    if (!accessKeyId || !secretAccessKey) {
      throw new Error('AWS credentials not found. Set AWS_ACCESS_KEY_ID and AWS_SECRET_ACCESS_KEY environment variables.')
    }

    return { accessKeyId, secretAccessKey, sessionToken }
  }

  private sign(
    headers: Record<string, string>,
    payload: string,
  ): Record<string, string> {
    const credentials = this.getCredentials()
    const host = `dynamodb.${this.region}.amazonaws.com`
    const now = new Date()
    const amzDate = now.toISOString().replace(/[:-]|\.\d{3}/g, '')
    const dateStamp = amzDate.slice(0, 8)

    const payloadHash = crypto.createHash('sha256').update(payload).digest('hex')

    const signedHeaders: Record<string, string> = {
      ...headers,
      'host': host,
      'x-amz-date': amzDate,
      'x-amz-content-sha256': payloadHash,
    }

    if (credentials.sessionToken) {
      signedHeaders['x-amz-security-token'] = credentials.sessionToken
    }

    // Create canonical request
    const sortedHeaderKeys = Object.keys(signedHeaders).sort()
    const canonicalHeaders = sortedHeaderKeys
      .map(k => `${k.toLowerCase()}:${signedHeaders[k].trim()}`)
      .join('\n')
    const signedHeadersList = sortedHeaderKeys.map(k => k.toLowerCase()).join(';')

    const canonicalRequest = [
      'POST',
      '/',
      '',
      canonicalHeaders,
      '',
      signedHeadersList,
      payloadHash,
    ].join('\n')

    // Create string to sign
    const algorithm = 'AWS4-HMAC-SHA256'
    const credentialScope = `${dateStamp}/${this.region}/dynamodb/aws4_request`
    const stringToSign = [
      algorithm,
      amzDate,
      credentialScope,
      crypto.createHash('sha256').update(canonicalRequest).digest('hex'),
    ].join('\n')

    const signingKey = this.getSigningKey(credentials.secretAccessKey, dateStamp)
    const signature = crypto.createHmac('sha256', signingKey).update(stringToSign).digest('hex')

    const authHeader = `${algorithm} Credential=${credentials.accessKeyId}/${credentialScope}, SignedHeaders=${signedHeadersList}, Signature=${signature}`

    return {
      ...signedHeaders,
      'Authorization': authHeader,
    }
  }

  private async request<T>(action: string, params: Record<string, any>): Promise<T> {
    const host = `dynamodb.${this.region}.amazonaws.com`
    const payload = JSON.stringify(params)

    const baseHeaders = {
      'content-type': 'application/x-amz-json-1.0',
      'x-amz-target': `DynamoDB_20120810.${action}`,
    }

    const headers = this.sign(baseHeaders, payload)

    const response = await fetch(`https://${host}/`, {
      method: 'POST',
      headers,
      body: payload,
      signal: AbortSignal.timeout(30_000),
    })

    if (!response.ok) {
      const text = await response.text()
      const err = new Error(`DynamoDB ${action} failed: ${response.status} ${text}`) as Error & { awsType?: string, statusCode?: number }
      err.statusCode = response.status
      try {
        const parsed = JSON.parse(text) as { __type?: string, code?: string }
        if (typeof parsed.__type === 'string') err.awsType = parsed.__type
        else if (typeof parsed.code === 'string') err.awsType = parsed.code
      }
      catch {
        // Non-JSON error body
      }
      throw err
    }

    try {
      return await response.json() as T
    }
    catch (err) {
      // Some DynamoDB actions (PutItem, DeleteItem) return empty bodies on success
      if (response.status === 200 && response.headers.get('content-length') === '0') {
        return {} as T
      }
      throw new Error(`DynamoDB ${action}: failed to parse response JSON: ${(err as Error).message}`)
    }
  }

  /**
   * Put an item into a table
   */
  async putItem(params: {
    TableName: string
    Item: Record<string, AttributeValue>
    ConditionExpression?: string
    ExpressionAttributeNames?: Record<string, string>
    ExpressionAttributeValues?: Record<string, AttributeValue>
  }): Promise<void> {
    await this.request('PutItem', params)
  }

  /**
   * Get an item from a table
   */
  async getItem(params: {
    TableName: string
    Key: Record<string, AttributeValue>
    ProjectionExpression?: string
    ExpressionAttributeNames?: Record<string, string>
  }): Promise<{ Item?: Record<string, AttributeValue> }> {
    return this.request('GetItem', params)
  }

  /**
   * Delete an item from a table
   */
  async deleteItem(params: {
    TableName: string
    Key: Record<string, AttributeValue>
  }): Promise<void> {
    await this.request('DeleteItem', params)
  }

  /**
   * Update an item in a table
   */
  async updateItem(params: {
    TableName: string
    Key: Record<string, AttributeValue>
    UpdateExpression: string
    ConditionExpression?: string
    ExpressionAttributeNames?: Record<string, string>
    ExpressionAttributeValues?: Record<string, AttributeValue>
    ReturnValues?: 'NONE' | 'ALL_OLD' | 'UPDATED_OLD' | 'ALL_NEW' | 'UPDATED_NEW'
  }): Promise<{ Attributes?: Record<string, AttributeValue> }> {
    return this.request('UpdateItem', params)
  }

  /**
   * Query items from a table
   */
  async query(params: {
    TableName: string
    IndexName?: string
    KeyConditionExpression: string
    FilterExpression?: string
    ProjectionExpression?: string
    ExpressionAttributeNames?: Record<string, string>
    ExpressionAttributeValues?: Record<string, AttributeValue>
    Limit?: number
    ScanIndexForward?: boolean
  }): Promise<{
    Items: Array<Record<string, AttributeValue>>
    Count: number
  }> {
    const allItems: Array<Record<string, AttributeValue>> = []
    let lastKey: Record<string, AttributeValue> | undefined
    const maxPages = 20

    for (let page = 0; page < maxPages; page++) {
      const remaining = params.Limit !== undefined ? params.Limit - allItems.length : undefined
      if (remaining !== undefined && remaining <= 0) break

      const response = await this.request<{
        Items?: Array<Record<string, AttributeValue>>
        LastEvaluatedKey?: Record<string, AttributeValue>
      }>('Query', {
        ...params,
        ...(remaining !== undefined ? { Limit: remaining } : {}),
        ...(lastKey ? { ExclusiveStartKey: lastKey } : {}),
      })

      if (response.Items) {
        allItems.push(...response.Items)
      }
      lastKey = response.LastEvaluatedKey
      if (!lastKey) break
    }

    return { Items: allItems, Count: allItems.length }
  }

  /**
   * Scan items from a table (paginates up to 10 pages)
   */
  async scan(params: {
    TableName: string
    FilterExpression?: string
    ProjectionExpression?: string
    ExpressionAttributeNames?: Record<string, string>
    ExpressionAttributeValues?: Record<string, AttributeValue>
    Limit?: number
    ExclusiveStartKey?: Record<string, AttributeValue>
  }): Promise<{
    Items: Array<Record<string, AttributeValue>>
    Count: number
    LastEvaluatedKey?: Record<string, AttributeValue>
  }> {
    const allItems: Array<Record<string, AttributeValue>> = []
    // Honor caller-supplied cursor; if absent, start fresh.
    let lastKey: Record<string, AttributeValue> | undefined = params.ExclusiveStartKey
    let pages = 0
    const maxPages = 10

    do {
      const scanParams = { ...params, ...(lastKey ? { ExclusiveStartKey: lastKey } : {}) }
      const result = await this.request<{
        Items?: Array<Record<string, AttributeValue>>
        Count?: number
        LastEvaluatedKey?: Record<string, AttributeValue>
      }>('Scan', scanParams)

      if (result.Items?.length) allItems.push(...result.Items)
      lastKey = result.LastEvaluatedKey
      pages++
    } while (lastKey && pages < maxPages)

    // Surface LastEvaluatedKey when we hit the page cap without exhausting
    // results so callers can continue with another scan() call.
    return { Items: allItems, Count: allItems.length, LastEvaluatedKey: lastKey }
  }

  /**
   * Helper: Marshal a JavaScript object to DynamoDB format
   */
  static marshal(obj: Record<string, any>): Record<string, AttributeValue> {
    const result: Record<string, AttributeValue> = {}
    for (const [key, value] of Object.entries(obj)) {
      if (value !== undefined) {
        result[key] = DynamoDBClient.marshalValue(value)
      }
    }
    return result
  }

  /**
   * Helper: Marshal a single value to DynamoDB format
   */
  static marshalValue(value: any): AttributeValue {
    if (value === null || value === undefined) {
      return { NULL: true }
    }
    if (typeof value === 'string') {
      return { S: value }
    }
    if (typeof value === 'number') {
      return { N: String(value) }
    }
    if (typeof value === 'boolean') {
      return { BOOL: value }
    }
    if (Array.isArray(value)) {
      return { L: value.map(v => DynamoDBClient.marshalValue(v)) }
    }
    if (typeof value === 'object') {
      return { M: DynamoDBClient.marshal(value) }
    }
    return { S: String(value) }
  }

  /**
   * Helper: Unmarshal DynamoDB format to JavaScript object
   */
  static unmarshal(item: Record<string, AttributeValue>): Record<string, any> {
    const result: Record<string, any> = {}
    for (const [key, value] of Object.entries(item)) {
      result[key] = DynamoDBClient.unmarshalValue(value)
    }
    return result
  }

  /**
   * Helper: Unmarshal a single DynamoDB value
   */
  static unmarshalValue(value: AttributeValue): any {
    if (value.S !== undefined)
      return value.S
    if (value.N !== undefined) {
      const num = Number(value.N)
      // Preserve as string if precision would be lost
      if (!Number.isSafeInteger(num) && value.N.indexOf('.') === -1 && num > Number.MAX_SAFE_INTEGER) {
        return value.N
      }
      return num
    }
    if (value.BOOL !== undefined)
      return value.BOOL
    if (value.NULL)
      return null
    if (value.L)
      return value.L.map(v => DynamoDBClient.unmarshalValue(v))
    if (value.M)
      return DynamoDBClient.unmarshal(value.M)
    if (value.SS)
      return value.SS
    if (value.NS)
      return value.NS.map(Number)
    if (value.B)
      return value.B
    if (value.BS)
      return value.BS
    return null
  }
}
