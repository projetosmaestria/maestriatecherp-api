const express = require('express');
const router = express.Router();
const verificarjwt = require('../../middlewares/verificarjwt');
const area = require('../../controllers/contabil/area_contador');

/* Tela inicial do Contábil e Escrita (área do contador): situação do mês e prazos de uma empresa. Só leitura. */

router.get('/', verificarjwt, (req, res) => {
	/* #swagger.tags = ['Contábil - Área do contador']
	   #swagger.description = 'Situação do mês e prazos de uma empresa liberada ao usuário (tela inicial do Contábil e Escrita): { data: { mes, hoje, mes_atual, empresa: { filial, nome, cnpj, uf, regime, simples }, blocos: { documentos (emitidos no mês: modelos, totais e entradas), sped_fiscal, sped_contribuicoes, competencia }, prazos: [{ chave, titulo, data (nula quando não há data certa), faltam (dias; negativo = passou), feito, detalhe }] } }. Cada bloco tem situacao (OK, PENDENTE, ATENCAO, ANDAMENTO ou NEUTRO), situacao_nome e texto. Sem permissão própria: o bloco sem a permissão da tela de origem (documentos 368.01, SPED 383.01, competência 163.01) volta { bloqueado: true, codigo }. 404 para empresa não liberada; 422 sem a empresa ou com o mês inválido.'
	   #swagger.parameters['filial'] = { in: 'query', required: true, type: 'integer', description: 'Código da empresa' }
	   #swagger.parameters['mes'] = { in: 'query', type: 'string', description: 'Mês (AAAA-MM). Padrão: o anterior ao atual' } */
	area.index(req, res);
});

module.exports = router;
