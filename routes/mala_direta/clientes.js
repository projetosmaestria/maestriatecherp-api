var express = require('express');
var router = express.Router();
var verificarjwt = require('../../middlewares/verificarjwt');
var clientes = require('../../controllers/mala_direta/clientes');

/*
 * Mala direta de clientes (SAX desktop: TForm_EtiqClientes; permissão 086). As etiquetas saem por POST /etiquetas/gerar
 * com a origem CLIENTE. A rota fixa /opcoes vem antes da listagem.
 */

/* GET opções da tela */
router.get('/opcoes', verificarjwt, (req, res) => {
    /* #swagger.tags = ['Mala direta - Clientes'] */
    /* #swagger.security = [{ "apiKeyAuth": [], "tokenApiSax": [] }] */
    /* #swagger.description = `Opções dos filtros da mala direta: atividades, regiões com as sub-regiões, redes/grupos, formas de pagamento, cidades e estados dos clientes, e os valores aceitos de endereço, tipo (clientes ou sócios), pessoa, ativo, compras e ordem. Exige a permissão 086.01.` */
    clientes.opcoes(req, res);
});

/* GET clientes da mala direta */
router.get('/', verificarjwt, (req, res) => {
    /* #swagger.tags = ['Mala direta - Clientes'] */
    /* #swagger.security = [{ "apiKeyAuth": [], "tokenApiSax": [] }] */
    /* #swagger.description = `Lista os clientes (ou os sócios dos clientes) que atendem aos filtros, com o endereço escolhido (principal, de cobrança ou de entrega; sem rua no escolhido, vale o principal), contato principal, vendedor e nascimento. Até 5.000 registros (<code>truncado</code> avisa quando passou). O <code>id</code> de cada linha vai em <code>registros</code> de POST /etiquetas/gerar (origem CLIENTE). Exige a permissão 086.01.<br><br>
        <b>Exemplo</b>: <code>GET /mala_direta/clientes?estado=PR&ativo=S&aniversario_de=01/12&aniversario_ate=31/12&endereco=COBRANCA</code>` */
    /* #swagger.parameters['texto'] = { in: 'query', type: 'string', description: 'Palavras do nome ou apelido; com 3 dígitos ou mais, também no CPF/CNPJ.', example: 'horizonte' } */
    /* #swagger.parameters['cliente'] = { in: 'query', type: 'string', description: 'Um cliente (código codificado), como o campo Cliente do desktop.' } */
    /* #swagger.parameters['codigo_de'] = { in: 'query', type: 'integer', description: 'Código inicial.' } */
    /* #swagger.parameters['codigo_ate'] = { in: 'query', type: 'integer', description: 'Código final.' } */
    /* #swagger.parameters['vendedor'] = { in: 'query', type: 'string', description: 'Vendedor do cadastro do cliente (código codificado).' } */
    /* #swagger.parameters['rede_grupo'] = { in: 'query', type: 'string', description: 'Rede/grupo (código codificado).' } */
    /* #swagger.parameters['forma_pagamento'] = { in: 'query', type: 'string', description: 'Forma de pagamento liberada ao cliente (código codificado).' } */
    /* #swagger.parameters['atividades'] = { in: 'query', type: 'string', description: 'Atividades (códigos separados por vírgula): qualquer atividade do cliente.', example: '3,7' } */
    /* #swagger.parameters['sem_atividade'] = { in: 'query', type: 'string', description: 'S para incluir os clientes sem atividade.', example: 'S' } */
    /* #swagger.parameters['regioes'] = { in: 'query', type: 'string', description: 'Regiões (códigos): clientes em qualquer sub-região delas.' } */
    /* #swagger.parameters['subregioes'] = { in: 'query', type: 'string', description: 'Sub-regiões (códigos separados por vírgula).' } */
    /* #swagger.parameters['sem_subregiao'] = { in: 'query', type: 'string', description: 'S para incluir os clientes sem sub-região.' } */
    /* #swagger.parameters['aniversario_de'] = { in: 'query', type: 'string', description: 'Aniversário de (dd/mm); do cliente ou, com tipo SOCIOS, do sócio. De 15/12 a 15/01 vira o ano.', example: '01/12' } */
    /* #swagger.parameters['aniversario_ate'] = { in: 'query', type: 'string', description: 'Aniversário até (dd/mm).', example: '31/12' } */
    /* #swagger.parameters['ativo'] = { in: 'query', type: 'string', description: 'TODOS, S ou N.', example: 'S' } */
    /* #swagger.parameters['pessoa'] = { in: 'query', type: 'string', description: 'TODAS, FISICA ou JURIDICA (sócios: sempre JURIDICA).', example: 'TODAS' } */
    /* #swagger.parameters['cidade'] = { in: 'query', type: 'string', description: 'Cidade (exata, como no cadastro).' } */
    /* #swagger.parameters['estado'] = { in: 'query', type: 'string', description: 'UF.', example: 'PR' } */
    /* #swagger.parameters['tipo'] = { in: 'query', type: 'string', description: 'CLIENTES (um por cliente) ou SOCIOS (um por sócio do cliente).', example: 'CLIENTES' } */
    /* #swagger.parameters['so_contatos'] = { in: 'query', type: 'string', description: 'S para só os cadastrados como contato (CLIENTE_CONTATO = S).' } */
    /* #swagger.parameters['nunca_faturou'] = { in: 'query', type: 'string', description: 'S para só os clientes sem nenhuma nota.' } */
    /* #swagger.parameters['compra'] = { in: 'query', type: 'string', description: 'TODOS, COMPROU_APOS (com nota a partir da data) ou NAO_COMPROU_APOS (com nota até a data e nenhuma depois).', example: 'NAO_COMPROU_APOS' } */
    /* #swagger.parameters['compra_data'] = { in: 'query', type: 'string', description: 'Data das compras (dd/mm/aaaa), obrigatória com compra diferente de TODOS.', example: '01/06/2026' } */
    /* #swagger.parameters['endereco'] = { in: 'query', type: 'string', description: 'PRINCIPAL, COBRANCA ou ENTREGA.', example: 'PRINCIPAL' } */
    /* #swagger.parameters['ordem'] = { in: 'query', type: 'string', description: 'CODIGO, NOME ou CIDADE (estado, cidade e nome).', example: 'NOME' } */
    clientes.listar(req, res);
});

module.exports = router;
