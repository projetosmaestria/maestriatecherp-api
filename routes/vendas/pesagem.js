const express = require('express');
const router = express.Router();
const verificarjwt = require('../../middlewares/verificarjwt');
const pesagem = require('../../controllers/vendas/pesagem');

/* Venda e Faturamento > Utilitários > Pesagem (Balança) (permissões 203 - Pesagem balança rodoviária). */

router.get('/opcoes', verificarjwt, (req, res) => {
	/* #swagger.tags = ['Vendas - Pesagem']
	   #swagger.description = 'Empresas liberadas, parâmetros da pesagem (balança IP/porta, múltiplas entradas, tara na entrada, ticket gera recebimento,
	   obrigatórios e campos visíveis), situações, etapas e o que o usuário pode (203.02 a 203.06). Exige 203.01.' */
	pesagem.opcoes(req, res);
});
router.get('/', verificarjwt, (req, res) => {
	/* #swagger.tags = ['Vendas - Pesagem']
	   #swagger.description = 'Pesagens (principal.cad_pesagem) com os cadastros ligados. Filtros: texto (placa ou código, até 10 termos), de/ate (entrada;
	   sem nenhum dos dois, os últimos 30 dias), saida_de/saida_ate, situacoes (ENTRADA,SAIDA,TARA,ENTRADA_SAIDA), operador, produto, cliente, contato,
	   sem_periodo=S, abertas_sempre=N (por padrão as em aberto aparecem fora do período), avancado (filtro avançado em JSON, campos em /pesagem/filtros),
	   somente_total=1 (só a contagem), ordem, offset, limit (-1 = exportação). Exige 203.01.' */
	pesagem.index(req, res);
});
router.get('/filtros', verificarjwt, (req, res) => {
	/* #swagger.tags = ['Vendas - Pesagem']
	   #swagger.description = 'Catálogo do filtro avançado da pesagem: campos, operadores, situações e filtros prontos. Exige 203.01.' */
	pesagem.filtros(req, res);
});
router.get('/veiculo', verificarjwt, (req, res) => {
	/* #swagger.tags = ['Vendas - Pesagem']
	   #swagger.description = 'Veículo pela placa (ou codigo), a tara do veículo pesada hoje e a pesagem em aberto da placa (ignorar = a própria pesagem). Exige 203.01.' */
	pesagem.veiculo(req, res);
});
router.get('/contatos', verificarjwt, (req, res) => {
	/* #swagger.tags = ['Vendas - Pesagem']
	   #swagger.description = 'Contatos do cliente (cli_cont), usados como origem/destino. Exige 203.01.' */
	pesagem.contatos(req, res);
});
router.post('/contatos', verificarjwt, (req, res) => {
	/* #swagger.tags = ['Vendas - Pesagem']
	   #swagger.description = 'Cadastra uma origem/destino (contato do cliente): cliente, nome, identificador e telefone. Devolve codigo e texto; 409 quando o cliente já tem a mesma.
	   Exige 203.01 e 001.06 (Contatos de clientes).' */
	pesagem.novoContato(req, res);
});
router.get('/buscas/:tipo', verificarjwt, (req, res) => {
	/* #swagger.tags = ['Vendas - Pesagem']
	   #swagger.description = 'Buscas do cadastro: veiculo, motorista, cliente, fornecedor, produto (ativos) ou operador (ativos), por texto ou código (texto, offset, limit). Exige 203.01.' */
	pesagem.buscar(req, res);
});
router.get('/ticket', verificarjwt, (req, res) => {
	/* #swagger.tags = ['Vendas - Pesagem']
	   #swagger.description = 'Modelo do ticket impresso pelo SAX Web, da empresa do login (Empresas > Parâmetros da empresa > Vendas: pesagem): titulo,
	   empresa { codigo, nome }, logo (true = imprimir a logo da empresa, lida em /empresa/:id/logo) e campos (chaves na ordem; sem escolha, o padrão). Exige 203.01.' */
	pesagem.ticket(req, res);
});
router.get('/:id', verificarjwt, (req, res) => {
	/* #swagger.tags = ['Vendas - Pesagem']
	   #swagger.description = 'A pesagem com os nomes, a próxima etapa, os m³ (densidade do produto), o título a receber do ticket e o que impede excluir. Exige 203.01.' */
	pesagem.detalhe(req, res);
});
router.post('/', verificarjwt, (req, res) => {
	/* #swagger.tags = ['Vendas - Pesagem']
	   #swagger.description = 'Pesagem nova: etapa (ENTRADA|SAIDA|TARA), peso e tipo_peso (AUTOMATICO só com balança configurada; MANUAL com balança exige 203.02),
	   operador, veiculo/placa, cavalo/placa_cavalo, motorista ou motorista_nome, cliente, contato, transportadora, fornecedor, produto, nota, peso_nota,
	   tara_desconto, valor_ticket, empresa (do título do ticket), revisao, traco, temperatura e observacao. Veículo com tara pesada hoje vira saída com a tara. Exige 203.01.' */
	pesagem.novo(req, res);
});
router.put('/:id', verificarjwt, (req, res) => {
	/* #swagger.tags = ['Vendas - Pesagem']
	   #swagger.description = 'Em aberto: a próxima pesagem (peso e tipo_peso) com os dados; finalizada: só os dados e, com 203.03, data_ent/hora_ent/data_sai/hora_sai. Exige 203.01.' */
	pesagem.alterar(req, res);
});
router.delete('/:id', verificarjwt, (req, res) => {
	/* #swagger.tags = ['Vendas - Pesagem']
	   #swagger.description = 'Exclui a pesagem, ou várias separadas por vírgula (1,2,3, até 200), que não estejam ligadas a uma nota fiscal. Tudo ou nada: com alguma ligada, 409 e nenhuma é excluída. O título a receber do ticket continua no financeiro. Exige 203.04.' */
	pesagem.excluir(req, res);
});

module.exports = router;
