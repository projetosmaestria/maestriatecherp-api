module.exports = function (app) {
    app.get('/pedido', (req, res) => {	 
        /*
        #swagger.tags = ['Pedido']
        #swagger.description = 'Lista de pedidos.' 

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
        #swagger.description = 'Endpoint para deletar um pedido.'
        */
	    
        return res.status(200).send(false)
    })
    app.post('/pedido', (req, res) => {
        /*
        #swagger.tags = ['Pedido']
        #swagger.description = 'Endpoint para deletar um pedido.'
        */
	    
        return res.status(200).send(false)
    })
    app.delete('/pedido/:id', (req, res) => {	    
        /*
        #swagger.tags = ['Pedido']
        #swagger.description = 'Endpoint para deletar um pedido.'
        #swagger.parameters['id'] = { description: 'ID do pedido.' }
        */
	    
        return res.status(200).send(false)
    })
}