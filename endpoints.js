module.exports = function (app) {
    app.get('/pedido', (req, res) => {	 
        /*
        #swagger.tags = ['Pedido']
        #swagger.description = 'Lista de pedidos.' 
        #swagger.security = [{
            "apiKeyAuth": ['eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJjb2RpZ28iOjYsInRpcG8iOiJGIiwibm9tZSI6IkRFSVNFIFJFTkFUQSBNQVJUSU5TIiwiYXBlbGlkbyI6IkRFSVNFIiwiZGF0YV9uYXNjIjoiMTk4Ni0wOS0yNiIsImVuZGVyZWNvIjoiUlVBIEJFTS1URS1WSS1BU1NPQklBRE9SIiwibnVtZXJvIjoiOTEiLCJjb21wbGVtZW50byI6IkNBU0EiLCJiYWlycm8iOiJDT05KVU5UTyBOT1ZPIENFTlRBVVJPIiwiY2lkYWRlIjoiQVJBUE9OR0FTIiwiZXN0YWRvIjoiUFIiLCJjZXAiOiI4NjcwOS01MzgiLCJ0ZWxlZm9uZSI6IigwMCkwMDAwMC0wMDAwIiwiY2VsdWxhciI6Iig0Myk5OTYxNS0xMjk4IiwiZW1haWwiOiIiLCJjcGYiOiIwNTYuNTY3LjkwOS0wOCIsInJnIjoiOTc2NjM4OTAiLCJjb2RfY2lkYWRlX2liZ2UiOjAsImNvZF9wYWlzX2liZ2UiOiIxMDU4Iiwic2VuaGEiOiIwZDhkOGRjNWIxYWJlMDJmMzFhZDc4YjczNWFhYjQxOTFkMGRjYWQ1YzUyYjc1NGNiNWIxYjE4ZjA2YjA0MGM4IiwiYXRpdm8iOiJTIiwiYWNlc3NvIjoiUyIsInN1cGVydmlzb3IiOiJTIiwiY29taXNzaW9uYWRvIjoiTiIsImRhdGFfY2FkYXN0cm8iOiIyMDE5LTAxLTMwIiwiZGF0YV9hdGl2YWNhbyI6IjIwMTktMDEtMzAiLCJpZGlvbWFfc2lzdGVtYSI6IlBPUlRVR1VFU19CUkFTSUwiLCJjZW50cm9fY3VzdG8iOjAsInNldG9yIjowLCJ0aXBvX3BlZGlkbyI6bnVsbCwiZ3J1cG9fdXN1YXJpb19pZCI6bnVsbCwiZGVwYXJ0YW1lbnRvX2lkIjpudWxsLCJvYnNlcnZhY29lcyI6eyJ0eXBlIjoiQnVmZmVyIiwiZGF0YSI6W119LCJpYXQiOjE2NzMyODQyNjh9.V2lxB9WoaGqQjM0vxMFHAqBT52WDItLYrGVmEGpuxr0'],
            "tokenApiSax": "4HYoeuqMI2HVuSseV6qxOf46l.ZLcnaifZaJNbjYMuPrGeN6u2R"
        }]

        #swagger.parameters['texto'] = {
            in: 'query',
                description: 'Texto para busca',
                type: 'Texto'
        }
        #swagger.parameters['data_inicial'] = {
            in: 'query',
                description: 'Data inicial para o filtro em data de cadastro',
                type: 'Data'
        }
        #swagger.parameters['data_final'] = {
            in: 'query',
                description: 'Data final para o filtro em data de cadastro',
                type: 'Data'
        }
        #swagger.parameters['ativo'] = {
            in: 'query',
                description: 'Indica se o pedido deve ser ativo',
                type: 'enum(S,N)'
        }
        #swagger.parameters['offset'] = {
            in: 'query',
                description: 'Posição da lista de arquivos onde deve começar a busca',
                type: 'Inteiro'
        }
        #swagger.parameters['limit'] = {
            in: 'query',
                description: 'Tamanho da lista de busca',
                type: 'Inteiro'
        }
        */

	    const texto = req.query.texto
        const data_inicial = req.query.data_inicial
        const data_final = req.query.data_final
        const ativo = req.query.ativo
        const offset = req.query.offset
        const limit = req.query.limit

        if(false)
            return res.status(404).send(false)

        return res.status(200).send(data)
    })
    app.get('/pedido/:id', (req, res) => {
        /*
        #swagger.tags = ['Pedido']
        #swagger.description = 'Endpoint para obter um pedido.'
        #swagger.parameters['id'] = { description: 'ID do pedido.' }
        #swagger.security = [{
            "apiKeyAuth": ['eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJjb2RpZ28iOjYsInRpcG8iOiJGIiwibm9tZSI6IkRFSVNFIFJFTkFUQSBNQVJUSU5TIiwiYXBlbGlkbyI6IkRFSVNFIiwiZGF0YV9uYXNjIjoiMTk4Ni0wOS0yNiIsImVuZGVyZWNvIjoiUlVBIEJFTS1URS1WSS1BU1NPQklBRE9SIiwibnVtZXJvIjoiOTEiLCJjb21wbGVtZW50byI6IkNBU0EiLCJiYWlycm8iOiJDT05KVU5UTyBOT1ZPIENFTlRBVVJPIiwiY2lkYWRlIjoiQVJBUE9OR0FTIiwiZXN0YWRvIjoiUFIiLCJjZXAiOiI4NjcwOS01MzgiLCJ0ZWxlZm9uZSI6IigwMCkwMDAwMC0wMDAwIiwiY2VsdWxhciI6Iig0Myk5OTYxNS0xMjk4IiwiZW1haWwiOiIiLCJjcGYiOiIwNTYuNTY3LjkwOS0wOCIsInJnIjoiOTc2NjM4OTAiLCJjb2RfY2lkYWRlX2liZ2UiOjAsImNvZF9wYWlzX2liZ2UiOiIxMDU4Iiwic2VuaGEiOiIwZDhkOGRjNWIxYWJlMDJmMzFhZDc4YjczNWFhYjQxOTFkMGRjYWQ1YzUyYjc1NGNiNWIxYjE4ZjA2YjA0MGM4IiwiYXRpdm8iOiJTIiwiYWNlc3NvIjoiUyIsInN1cGVydmlzb3IiOiJTIiwiY29taXNzaW9uYWRvIjoiTiIsImRhdGFfY2FkYXN0cm8iOiIyMDE5LTAxLTMwIiwiZGF0YV9hdGl2YWNhbyI6IjIwMTktMDEtMzAiLCJpZGlvbWFfc2lzdGVtYSI6IlBPUlRVR1VFU19CUkFTSUwiLCJjZW50cm9fY3VzdG8iOjAsInNldG9yIjowLCJ0aXBvX3BlZGlkbyI6bnVsbCwiZ3J1cG9fdXN1YXJpb19pZCI6bnVsbCwiZGVwYXJ0YW1lbnRvX2lkIjpudWxsLCJvYnNlcnZhY29lcyI6eyJ0eXBlIjoiQnVmZmVyIiwiZGF0YSI6W119LCJpYXQiOjE2NzMyODQyNjh9.V2lxB9WoaGqQjM0vxMFHAqBT52WDItLYrGVmEGpuxr0'],
            "tokenApiSax": "4HYoeuqMI2HVuSseV6qxOf46l.ZLcnaifZaJNbjYMuPrGeN6u2R"
        }]

        #swagger.parameters['texto'] = {
            in: 'query',
                description: 'Texto para busca',
                type: 'Texto'
        }
        #swagger.parameters['data_inicial'] = {
            in: 'query',
                description: 'Data inicial para o filtro em data de cadastro',
                type: 'Data'
        }
        #swagger.parameters['data_final'] = {
            in: 'query',
                description: 'Data final para o filtro em data de cadastro',
                type: 'Data'
        }
        #swagger.parameters['ativo'] = {
            in: 'query',
                description: 'Indica se o pedido deve ser ativo',
                type: 'enum(S,N)'
        }
        #swagger.parameters['offset'] = {
            in: 'query',
                description: 'Posição da lista de arquivos onde deve começar a busca',
                type: 'Inteiro'
        }
        #swagger.parameters['limit'] = {
            in: 'query',
                description: 'Tamanho da lista de busca',
                type: 'Inteiro'
        }
        */

	    const texto = req.query.texto
        const data_inicial = req.query.data_inicial
        const data_final = req.query.data_final
        const ativo = req.query.ativo
        const offset = req.query.offset
        const limit = req.query.limit

        return res.status(200).send(false)
    })
    app.put('/pedido', (req, res) => {
        /*
        #swagger.tags = ['Pedido']
        #swagger.description = 'Endpoint para atualizar um pedido.'
        #swagger.security = [{
            "apiKeyAuth": ['eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJjb2RpZ28iOjYsInRpcG8iOiJGIiwibm9tZSI6IkRFSVNFIFJFTkFUQSBNQVJUSU5TIiwiYXBlbGlkbyI6IkRFSVNFIiwiZGF0YV9uYXNjIjoiMTk4Ni0wOS0yNiIsImVuZGVyZWNvIjoiUlVBIEJFTS1URS1WSS1BU1NPQklBRE9SIiwibnVtZXJvIjoiOTEiLCJjb21wbGVtZW50byI6IkNBU0EiLCJiYWlycm8iOiJDT05KVU5UTyBOT1ZPIENFTlRBVVJPIiwiY2lkYWRlIjoiQVJBUE9OR0FTIiwiZXN0YWRvIjoiUFIiLCJjZXAiOiI4NjcwOS01MzgiLCJ0ZWxlZm9uZSI6IigwMCkwMDAwMC0wMDAwIiwiY2VsdWxhciI6Iig0Myk5OTYxNS0xMjk4IiwiZW1haWwiOiIiLCJjcGYiOiIwNTYuNTY3LjkwOS0wOCIsInJnIjoiOTc2NjM4OTAiLCJjb2RfY2lkYWRlX2liZ2UiOjAsImNvZF9wYWlzX2liZ2UiOiIxMDU4Iiwic2VuaGEiOiIwZDhkOGRjNWIxYWJlMDJmMzFhZDc4YjczNWFhYjQxOTFkMGRjYWQ1YzUyYjc1NGNiNWIxYjE4ZjA2YjA0MGM4IiwiYXRpdm8iOiJTIiwiYWNlc3NvIjoiUyIsInN1cGVydmlzb3IiOiJTIiwiY29taXNzaW9uYWRvIjoiTiIsImRhdGFfY2FkYXN0cm8iOiIyMDE5LTAxLTMwIiwiZGF0YV9hdGl2YWNhbyI6IjIwMTktMDEtMzAiLCJpZGlvbWFfc2lzdGVtYSI6IlBPUlRVR1VFU19CUkFTSUwiLCJjZW50cm9fY3VzdG8iOjAsInNldG9yIjowLCJ0aXBvX3BlZGlkbyI6bnVsbCwiZ3J1cG9fdXN1YXJpb19pZCI6bnVsbCwiZGVwYXJ0YW1lbnRvX2lkIjpudWxsLCJvYnNlcnZhY29lcyI6eyJ0eXBlIjoiQnVmZmVyIiwiZGF0YSI6W119LCJpYXQiOjE2NzMyODQyNjh9.V2lxB9WoaGqQjM0vxMFHAqBT52WDItLYrGVmEGpuxr0'],
            "tokenApiSax": "4HYoeuqMI2HVuSseV6qxOf46l.ZLcnaifZaJNbjYMuPrGeN6u2R"
        }]
        #swagger.parameters['body] = {
            in: 'body',
                description: 'Json com dados para alteração',
                type: 'JSON'
        }
        */
	    
        return res.status(200).send(false)
    })
    app.post('/pedido', (req, res) => {
        /*
        #swagger.tags = ['Pedido']
        #swagger.description = 'Endpoint para inserir um pedido.'
        #swagger.security = [{
            "apiKeyAuth": ['eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJjb2RpZ28iOjYsInRpcG8iOiJGIiwibm9tZSI6IkRFSVNFIFJFTkFUQSBNQVJUSU5TIiwiYXBlbGlkbyI6IkRFSVNFIiwiZGF0YV9uYXNjIjoiMTk4Ni0wOS0yNiIsImVuZGVyZWNvIjoiUlVBIEJFTS1URS1WSS1BU1NPQklBRE9SIiwibnVtZXJvIjoiOTEiLCJjb21wbGVtZW50byI6IkNBU0EiLCJiYWlycm8iOiJDT05KVU5UTyBOT1ZPIENFTlRBVVJPIiwiY2lkYWRlIjoiQVJBUE9OR0FTIiwiZXN0YWRvIjoiUFIiLCJjZXAiOiI4NjcwOS01MzgiLCJ0ZWxlZm9uZSI6IigwMCkwMDAwMC0wMDAwIiwiY2VsdWxhciI6Iig0Myk5OTYxNS0xMjk4IiwiZW1haWwiOiIiLCJjcGYiOiIwNTYuNTY3LjkwOS0wOCIsInJnIjoiOTc2NjM4OTAiLCJjb2RfY2lkYWRlX2liZ2UiOjAsImNvZF9wYWlzX2liZ2UiOiIxMDU4Iiwic2VuaGEiOiIwZDhkOGRjNWIxYWJlMDJmMzFhZDc4YjczNWFhYjQxOTFkMGRjYWQ1YzUyYjc1NGNiNWIxYjE4ZjA2YjA0MGM4IiwiYXRpdm8iOiJTIiwiYWNlc3NvIjoiUyIsInN1cGVydmlzb3IiOiJTIiwiY29taXNzaW9uYWRvIjoiTiIsImRhdGFfY2FkYXN0cm8iOiIyMDE5LTAxLTMwIiwiZGF0YV9hdGl2YWNhbyI6IjIwMTktMDEtMzAiLCJpZGlvbWFfc2lzdGVtYSI6IlBPUlRVR1VFU19CUkFTSUwiLCJjZW50cm9fY3VzdG8iOjAsInNldG9yIjowLCJ0aXBvX3BlZGlkbyI6bnVsbCwiZ3J1cG9fdXN1YXJpb19pZCI6bnVsbCwiZGVwYXJ0YW1lbnRvX2lkIjpudWxsLCJvYnNlcnZhY29lcyI6eyJ0eXBlIjoiQnVmZmVyIiwiZGF0YSI6W119LCJpYXQiOjE2NzMyODQyNjh9.V2lxB9WoaGqQjM0vxMFHAqBT52WDItLYrGVmEGpuxr0'],
            "tokenApiSax": "4HYoeuqMI2HVuSseV6qxOf46l.ZLcnaifZaJNbjYMuPrGeN6u2R"
        }]
        #swagger.parameters['body] = {
            in: 'body',
                description: 'Json com dados para inserção',
                type: 'JSON'
        }
        */
	    
        return res.status(200).send(false)
    })
    app.delete('/pedido/:id', (req, res) => {	    
        /*
        #swagger.tags = ['Pedido']
        #swagger.description = 'Endpoint para deletar um pedido.'
        #swagger.parameters['id'] = { description: 'ID do pedido.' }
        #swagger.security = [{
            "apiKeyAuth": ['eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJjb2RpZ28iOjYsInRpcG8iOiJGIiwibm9tZSI6IkRFSVNFIFJFTkFUQSBNQVJUSU5TIiwiYXBlbGlkbyI6IkRFSVNFIiwiZGF0YV9uYXNjIjoiMTk4Ni0wOS0yNiIsImVuZGVyZWNvIjoiUlVBIEJFTS1URS1WSS1BU1NPQklBRE9SIiwibnVtZXJvIjoiOTEiLCJjb21wbGVtZW50byI6IkNBU0EiLCJiYWlycm8iOiJDT05KVU5UTyBOT1ZPIENFTlRBVVJPIiwiY2lkYWRlIjoiQVJBUE9OR0FTIiwiZXN0YWRvIjoiUFIiLCJjZXAiOiI4NjcwOS01MzgiLCJ0ZWxlZm9uZSI6IigwMCkwMDAwMC0wMDAwIiwiY2VsdWxhciI6Iig0Myk5OTYxNS0xMjk4IiwiZW1haWwiOiIiLCJjcGYiOiIwNTYuNTY3LjkwOS0wOCIsInJnIjoiOTc2NjM4OTAiLCJjb2RfY2lkYWRlX2liZ2UiOjAsImNvZF9wYWlzX2liZ2UiOiIxMDU4Iiwic2VuaGEiOiIwZDhkOGRjNWIxYWJlMDJmMzFhZDc4YjczNWFhYjQxOTFkMGRjYWQ1YzUyYjc1NGNiNWIxYjE4ZjA2YjA0MGM4IiwiYXRpdm8iOiJTIiwiYWNlc3NvIjoiUyIsInN1cGVydmlzb3IiOiJTIiwiY29taXNzaW9uYWRvIjoiTiIsImRhdGFfY2FkYXN0cm8iOiIyMDE5LTAxLTMwIiwiZGF0YV9hdGl2YWNhbyI6IjIwMTktMDEtMzAiLCJpZGlvbWFfc2lzdGVtYSI6IlBPUlRVR1VFU19CUkFTSUwiLCJjZW50cm9fY3VzdG8iOjAsInNldG9yIjowLCJ0aXBvX3BlZGlkbyI6bnVsbCwiZ3J1cG9fdXN1YXJpb19pZCI6bnVsbCwiZGVwYXJ0YW1lbnRvX2lkIjpudWxsLCJvYnNlcnZhY29lcyI6eyJ0eXBlIjoiQnVmZmVyIiwiZGF0YSI6W119LCJpYXQiOjE2NzMyODQyNjh9.V2lxB9WoaGqQjM0vxMFHAqBT52WDItLYrGVmEGpuxr0'],
            "tokenApiSax": "4HYoeuqMI2HVuSseV6qxOf46l.ZLcnaifZaJNbjYMuPrGeN6u2R"
        }]
        */
	    
        return res.status(200).send(false)
    })
}