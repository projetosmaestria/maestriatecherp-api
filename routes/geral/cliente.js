var express = require('express');
var router = express.Router();
var verificarjwt = require("../../middlewares/verificarjwt");
var cliente = require("../../controllers/geral/cliente");

/* GET clientes */
router.get('/', verificarjwt, (req, res) => {
	cliente.index(req, res);
});

/* GET catálogo do filtro avançado (antes de /:id) */
router.get('/filtros', verificarjwt, (req, res) => {
	cliente.filtros(req, res);
});

/* Cadastro completo: regras dos parâmetros, opções das listas e aviso de endereço repetido (antes de /:id) */
const cadastro = require("../../controllers/geral/cliente_cadastro");
router.get('/parametros', verificarjwt, (req, res) => cadastro.parametros(req, res));
router.get('/endereco_repetido', verificarjwt, (req, res) => cadastro.enderecoRepetido(req, res));
/* Opções das listas de sócios, especialidades, descontos, inscrições e transação/série (antes de /:id) */
router.get('/opcoes_complemento', verificarjwt, (req, res) => require("../../controllers/geral/cliente_complemento").opcoes(req, res));

/* Relatório de clientes (botão Imprimir do desktop; antes de /:id) */
const relatorio = require("../../controllers/geral/cliente_relatorio");
router.get('/relatorio/opcoes', verificarjwt, (req, res) => relatorio.opcoes(req, res));
router.get('/relatorio', verificarjwt, (req, res) => relatorio.index(req, res));

/* Alterações dinâmicas de clientes (controllers/geral/cliente_alteracao.js; antes de /:id) */
const alteracao = require("../../controllers/geral/cliente_alteracao");
router.get('/alteracao_dinamica', verificarjwt, (req, res) => alteracao.index(req, res));
router.get('/alteracao_dinamica/tabelas', verificarjwt, (req, res) => alteracao.tabelas(req, res));
router.get('/alteracao_dinamica/rede', verificarjwt, (req, res) => alteracao.outrosDaRede(req, res));
router.post('/alteracao_dinamica/previa', verificarjwt, (req, res) => alteracao.previa(req, res));
router.post('/alteracao_dinamica', verificarjwt, (req, res) => alteracao.efetivar(req, res));

/* Ações do menu "Mais ações" da listagem (controllers/geral/cliente_acoes.js) */
const acoes = require("../../controllers/geral/cliente_acoes");
router.get('/:id/posicao', verificarjwt, (req, res) => acoes.posicao(req, res));
router.get('/:id/compras', verificarjwt, (req, res) => acoes.compras(req, res));
router.get('/:id/saldos', verificarjwt, (req, res) => acoes.saldos(req, res));
router.get('/:id/historicos', verificarjwt, (req, res) => acoes.historicos(req, res));
router.get('/:id/historico_vendedor', verificarjwt, (req, res) => acoes.historicoVendedor(req, res));
router.get('/:id/conta_corrente', verificarjwt, (req, res) => acoes.contaCorrente(req, res)); // data_inicial, data_final, filial, itens=1, so_financeiro=1
router.put('/:id/credito', verificarjwt, (req, res) => acoes.liberarCredito(req, res));
router.get('/:id/contatos_efetuados', verificarjwt, (req, res) => acoes.contatosEfetuados(req, res));
router.post('/:id/contatos_efetuados', verificarjwt, (req, res) => acoes.incluirContatoEfetuado(req, res)); // { canal, mensagem, efetivado }
router.delete('/:id/contatos_efetuados/:contato', verificarjwt, (req, res) => acoes.excluirContatoEfetuado(req, res));

/* Catálogos enviados do Mais ações (controllers/geral/cliente_catalogos.js) */
const catalogos = require("../../controllers/geral/cliente_catalogos");
router.get('/:id/catalogos', verificarjwt, (req, res) => catalogos.index(req, res));
router.post('/:id/catalogos', verificarjwt, (req, res) => catalogos.adicionar(req, res)); // { catalogo }
router.post('/:id/catalogos/enviados', verificarjwt, (req, res) => catalogos.enviados(req, res)); // { linhas: [] }
router.post('/:id/catalogos/etiqueta', verificarjwt, (req, res) => catalogos.etiqueta(req, res)); // { gabarito, endereco, copias, posicao_inicial, marcar_envio, linhas }
router.delete('/:id/catalogos/:linha', verificarjwt, (req, res) => catalogos.remover(req, res));

/* Fotos, anexos e produtos que o cliente possui (controllers/geral/cliente_arquivos.js; gravam na hora) */
const arquivos = require("../../controllers/geral/cliente_arquivos");
router.get('/:id/fotos', verificarjwt, (req, res) => arquivos.fotos(req, res));
router.post('/:id/fotos', verificarjwt, (req, res) => arquivos.fotoIncluir(req, res));
router.get('/:id/fotos/:foto', verificarjwt, (req, res) => arquivos.foto(req, res));
router.put('/:id/fotos/:foto', verificarjwt, (req, res) => arquivos.fotoAlterar(req, res));
router.delete('/:id/fotos/:foto', verificarjwt, (req, res) => arquivos.fotoRemover(req, res));
router.get('/:id/anexos', verificarjwt, (req, res) => arquivos.anexos(req, res));
router.post('/:id/anexos', verificarjwt, (req, res) => arquivos.anexoIncluir(req, res));
router.get('/:id/anexos/:anexo', verificarjwt, (req, res) => arquivos.anexo(req, res));
router.put('/:id/anexos/:anexo', verificarjwt, (req, res) => arquivos.anexoAlterar(req, res));
router.delete('/:id/anexos/:anexo', verificarjwt, (req, res) => arquivos.anexoRemover(req, res));
router.get('/:id/produtos_possui', verificarjwt, (req, res) => arquivos.produtos(req, res));
router.post('/:id/produtos_possui', verificarjwt, (req, res) => arquivos.produtoIncluir(req, res));
router.put('/:id/produtos_possui/:item', verificarjwt, (req, res) => arquivos.produtoAlterar(req, res));
router.delete('/:id/produtos_possui/:item', verificarjwt, (req, res) => arquivos.produtoRemover(req, res));

/* GET resumo do cliente para o painel de prévia da listagem */
router.get('/:id/resumo', verificarjwt, (req, res) => {
	cliente.resumo(req, res);
});

/* GET todas as colunas do cliente (seção somente leitura da tela de clientes) */
router.get('/:id/informacoes', verificarjwt, (req, res) => {
	cliente.informacoes(req, res);
});

/* GET cliente */
router.get('/:id', verificarjwt, (req, res) => {
	cliente.read(req, res);
});

/* PUT cliente */
router.put('/:id', verificarjwt, (req, res) => {
	cliente.update(req, res);
});

/* POST cliente */
router.post('/', verificarjwt, (req, res) => {
	cliente.create(req, res);
});

/* DELETE cliente */
router.delete('/:id', verificarjwt, async (req, res) => {
	cliente.delete(req, res);
});

module.exports = router;
