const express = require('express');
const router = express.Router();
const painel = require('../../controllers/contabil/painel_escritorio');

/*
 * Painel do escritório contábil: os clientes de um contador numa lista só. Sem o JWT de empresa (o contador ainda não entrou em
 * nenhuma, ou está em uma delas): usa a chave devolvida por /entrar. Não é liberado para tokens de integração.
 */

router.post('/entrar', (req, res) => {
	/* #swagger.tags = ['Contábil - Painel do escritório']
	   #swagger.description = 'Confere { email, senha } da conta Xkey e devolve { chave, validade (segundos, 12 horas), empresas (quantas na lista da conta) } para consultar o painel. A senha não é guardada. { remoto: true, cnpjs } é a chamada da API central na API de um cliente com servidor próprio. 401 e-mail ou senha inválidos; 403 usuário da equipe Xkey; 429 muitas tentativas; 503 Xkey fora do ar.' */
	painel.entrar(req, res);
});

router.get('/', (req, res) => {
	/* #swagger.tags = ['Contábil - Painel do escritório']
	   #swagger.description = 'Situação do mês das empresas em que a conta Xkey é contador (header x-chave-painel), uma linha por empresa liberada, sem valores em dinheiro: { mes, hoje, gerado_em, em_cache, em_andamento, progresso: { lidos, total }, refazer_entrada, resumo: { total, atencao, esperando, prazo, sped, sem_leitura }, empresas: [{ cnpj (da entrada no cliente), cliente, servidor_proprio, leitura (OK, SEM_ACESSO, ENTRAR, ERRO), mensagem, filial, nome, cnpj_empresa, uf, simples, acesso_ate, blocos: { documentos, sped_fiscal, sped_contribuicoes, fechamento }, proximo_prazo: { chave, titulo, data, faltam }, guias: { nao_enviadas, nao_pagas, vencidas }, pendencias: { esperando }, validades: { a_vencer, vencidos }, motivos, atencao, marcas: { esperando, prazo, sped } }] }. Bloco sem permissão no cliente volta { bloqueado: true, codigo }; nulo quando o banco do cliente ainda não tem o recurso. Primeiro as que precisam de atenção. O resumo não muda com os filtros. Com em_andamento, consulte de novo; com refazer_entrada, um servidor próprio pede nova entrada (POST /contador_painel/entrar). 401 chave vencida ou API reiniciada; 422 mês inválido.'
	   #swagger.parameters['mes'] = { in: 'query', type: 'string', description: 'Mês (AAAA-MM), até o atual. Padrão: o anterior ao atual' }
	   #swagger.parameters['texto'] = { in: 'query', type: 'string', description: 'Nome ou CNPJ' }
	   #swagger.parameters['filtro'] = { in: 'query', type: 'string', enum: ['ESPERANDO', 'PRAZO', 'SPED'], description: 'Esperando você, prazo em até 5 dias ou SPED a gerar' }
	   #swagger.parameters['atualizar'] = { in: 'query', type: 'string', enum: ['1'], description: 'Lê de novo, sem o resultado guardado por 10 minutos' }
	   #swagger.parameters['esperar'] = { in: 'query', type: 'integer', description: 'Segundos que a resposta espera a leitura (0 a 25). Padrão: 25' } */
	painel.index(req, res);
});

module.exports = router;
