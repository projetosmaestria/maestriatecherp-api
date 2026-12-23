var express = require('express');
var router = express.Router();
var verificarjwt = require("../../middlewares/verificarjwt");
var produto = require("../../controllers/compra/produto");
var cadastro = require("../../controllers/compra/produto_cadastro");
var filtros = require("../../controllers/compra/produto_filtros");

/* GET produtos */
router.get('/', verificarjwt, (req, res) => {
	produto.index(req, res);
});

/* GET listagem da tela de cadastro (Produtos) */
router.get('/cadastro', verificarjwt, (req, res) => {
	cadastro.index(req, res);
});

/* GET catálogo dos filtros avançados da listagem (campos, operadores, opções e atalhos) */
router.get('/cadastro/filtros', verificarjwt, (req, res) => {
	filtros.catalogo(req, res);
});

/* GET CEST do NCM de uma classificação fiscal (lista do campo CEST do cadastro) */
router.get('/cadastro/cest/:classFiscal', verificarjwt, (req, res) => {
	cadastro.cests(req, res);
});

/* GET produto completo para a tela de cadastro */
router.get('/cadastro/:id', verificarjwt, (req, res) => {
	cadastro.read(req, res);
});

/* Prévia e "Mais ações" da listagem (controllers/compra/produto_acoes.js) */
const acoes = require('../../controllers/compra/produto_acoes');
router.get('/:id/resumo', verificarjwt, (req, res) => acoes.resumo(req, res));
router.get('/:id/clientes', verificarjwt, (req, res) => acoes.clientes(req, res));
router.get('/:id/fornecedores', verificarjwt, (req, res) => acoes.fornecedores(req, res));
router.get('/:id/orcamentos', verificarjwt, (req, res) => acoes.orcamentos(req, res));
router.get('/:id/regras', verificarjwt, (req, res) => acoes.regras(req, res));
router.post('/:id/duplicar', verificarjwt, (req, res) => acoes.duplicar(req, res));
router.get('/:id/lotes', verificarjwt, (req, res) => acoes.lotes(req, res));
router.get('/:id/observacoes', verificarjwt, (req, res) => acoes.observacoes(req, res));
router.post('/:id/observacoes', verificarjwt, (req, res) => acoes.incluirObservacao(req, res));
router.delete('/:id/observacoes/:obs', verificarjwt, (req, res) => acoes.excluirObservacao(req, res));
router.get('/:id/unidades_distribuicao', verificarjwt, (req, res) => acoes.unidadesDistribuicao(req, res));
router.get('/:id/estrutura/estoque', verificarjwt, (req, res) => acoes.estoqueEngenharia(req, res));

/* Onde o produto é componente, estoque inventariado e volumes (controllers/compra/produto_consultas.js) */
const consultas = require('../../controllers/compra/produto_consultas');
router.get('/:id/compondo_lotes', verificarjwt, (req, res) => {
	/* #swagger.tags = ['Compras']
	   #swagger.description = `Lotes de montagem abertos, sem pedido, em que o produto é componente, com o que falta montar. Exige 009.01.` */
	consultas.compondoLotes(req, res);
});
router.get('/:id/compondo_pedidos', verificarjwt, (req, res) => {
	/* #swagger.tags = ['Compras']
	   #swagger.description = `Pedidos de venda a faturar em que o produto é componente, com a quantidade pendente. Exige 009.01.` */
	consultas.compondoPedidos(req, res);
});
router.get('/:id/estoque_inventariado', verificarjwt, (req, res) => {
	/* #swagger.tags = ['Compras']
	   #swagger.description = `Estoque fiscal (inventário + notas), custo médio fiscal e total do produto por empresa liberada. Exige 009.14; os custos, 009.11.` */
	consultas.estoqueInventariado(req, res);
});
router.get('/:id/volumes', verificarjwt, (req, res) => {
	/* #swagger.tags = ['Compras']
	   #swagger.description = `Volumes do produto (produtos_volumes): medidas em cm, peso em kg e empilhamento máximo. Exige 009.01.` */
	consultas.volumes(req, res);
});
router.put('/:id/volumes', verificarjwt, (req, res) => {
	/* #swagger.tags = ['Compras']
	   #swagger.description = `Grava a lista de volumes { volumes: [{ id, altura, largura, profundidade, peso, empilhamento }] }. Volume com endereço no armazém não pode sair (409). Exige 009.03.` */
	consultas.gravarVolumes(req, res);
});

/* Anexos do produto (anexos_produto/_itens, como o desktop; gravam na hora) e Destacar (009.44) */
const anexos = require('../../controllers/compra/produto_anexos');
router.get('/:id/anexos', verificarjwt, (req, res) => anexos.listar(req, res));
router.post('/:id/anexos', verificarjwt, (req, res) => anexos.incluir(req, res));
router.get('/:id/anexos/:anexo', verificarjwt, (req, res) => anexos.baixar(req, res));
router.put('/:id/anexos/:anexo', verificarjwt, (req, res) => anexos.alterar(req, res));
router.delete('/:id/anexos/:anexo', verificarjwt, (req, res) => anexos.remover(req, res));
const destaque = require('../../controllers/compra/produto_destaque');
router.put('/:id/destaque', verificarjwt, (req, res) => destaque.alternar(req, res));

/* Seções do cadastro que vieram do menu de contexto do desktop (gravam na hora): local e estoque mínimo por setor
   (controllers/compra/produto_setores.js), códigos extras e comissão de montagem (controllers/compra/produto_extras.js) */
const setoresProduto = require('../../controllers/compra/produto_setores');
router.get('/:id/setores', verificarjwt, (req, res) => setoresProduto.listar(req, res));
router.put('/:id/setores', verificarjwt, (req, res) => setoresProduto.gravar(req, res));
router.get('/:id/setores/:setor/historico', verificarjwt, (req, res) => setoresProduto.historico(req, res));
const extrasProduto = require('../../controllers/compra/produto_extras');
router.get('/:id/codigos_extras', verificarjwt, (req, res) => extrasProduto.codigos(req, res));
router.put('/:id/codigos_extras', verificarjwt, (req, res) => extrasProduto.gravarCodigos(req, res));
router.get('/:id/comissao_montagem', verificarjwt, (req, res) => extrasProduto.comissoes(req, res));
router.put('/:id/comissao_montagem', verificarjwt, (req, res) => extrasProduto.gravarComissoes(req, res));
router.get('/:id/classificacao', verificarjwt, (req, res) => extrasProduto.classificacao(req, res));
router.put('/:id/classificacao', verificarjwt, (req, res) => extrasProduto.gravarClassificacao(req, res));
/* Capacidade por tipo de veículo (base da previsão de viagem do orçamento; controllers/compra/produto_cargas.js) */
const cargasProduto = require('../../controllers/compra/produto_cargas');
router.get('/cargas/disponivel', verificarjwt, (req, res) => {
	/* #swagger.tags = ['Compras']
	   #swagger.description = `Se a seção "Capacidade por tipo de veículo" do cadastro de produtos está disponível: { disponivel (tabela do desktop e
	   parâmetro do sistema "Previsão de viagens" = S), tabela, parametro, tipos: [{ codigo, descricao, valor_km }] (tipos de veículo ativos) }.` */
	cargasProduto.disponivel(req, res);
});
router.get('/:id/cargas', verificarjwt, (req, res) => {
	/* #swagger.tags = ['Compras']
	   #swagger.description = `Capacidade do produto por tipo de veículo (principal.carga_produto_tipoveiculo): quantas unidades cabem numa viagem de cada
	   tipo. Devolve { disponivel, tabela, parametro, itens: [{ tipo_veiculo_id, descricao, ativo, valor_km, quantidade }], tipos (ativos),
	   pode_alterar, aviso }. Exige 009.01.` */
	cargasProduto.listar(req, res);
});
router.put('/:id/cargas', verificarjwt, (req, res) => {
	/* #swagger.tags = ['Compras']
	   #swagger.description = `Substitui a capacidade do produto por tipo de veículo: { cargas: [{ tipo_veiculo_id, quantidade }] }. Exige 009.03 (Alterar).
	   422 para tipo inexistente, inativo (que ainda não estava no produto) ou repetido e quantidade zero ou negativa. Registra no histórico do produto.` */
	cargasProduto.gravar(req, res);
});

/* Estrutura (composição) do produto: consulta, onde é usado e custo pela composição (controllers/compra/produto_estrutura.js) */
const estrutura = require('../../controllers/compra/produto_estrutura');
router.get('/:id/estrutura', verificarjwt, (req, res) => estrutura.listar(req, res));
router.get('/:id/estrutura/usos', verificarjwt, (req, res) => estrutura.usos(req, res));
router.get('/:id/estrutura/custo', verificarjwt, (req, res) => estrutura.custo(req, res));
router.post('/:id/estrutura/custo', verificarjwt, (req, res) => estrutura.atualizarCusto(req, res));

/* Alterar item na engenharia: troca um componente por outro nas estruturas que o usam (controllers/compra/produto_engenharia.js) */
const engenharia = require('../../controllers/compra/produto_engenharia');
router.get('/:id/engenharia/troca', verificarjwt, (req, res) => engenharia.listar(req, res));
router.post('/:id/engenharia/troca/previa', verificarjwt, (req, res) => engenharia.previa(req, res));
router.post('/:id/engenharia/troca', verificarjwt, (req, res) => engenharia.trocar(req, res));

/* Bloco de preços do cadastro: tabelas do usuário, demonstrativo e simulação (controllers/compra/produto_precos.js) */
const precosProduto = require('../../controllers/compra/produto_precos');
router.get('/:id/precos', verificarjwt, (req, res) => precosProduto.listar(req, res));
router.get('/:id/precos/:tabela', verificarjwt, (req, res) => precosProduto.ler(req, res));
router.post('/:id/precos/:tabela/simular', verificarjwt, (req, res) => precosProduto.simular(req, res));

/* GET arquivo de uma foto (sem token, para <img>) */
router.get('/foto/arquivo/:codigo', (req, res) => {
	/* #swagger.tags = ['Compras'] */
	/* #swagger.description = `Uma foto do produto pelo código (fotos_prod.CODIGO, ver GET /produto/:id/fotos). Aceita <code>?largura=</code> (miniatura) e ETag/304 como GET /produto/foto/:id; 404 sem foto.` */
	cadastro.fotoArquivo(req, res);
});

/* Fotos do produto na tela de cadastro: incluir, ordenar e remover */
/* GET relação das fotos (sem conteúdo) */
router.get('/:id/fotos', verificarjwt, (req, res) => {
	/* #swagger.tags = ['Compras'] */
	/* #swagger.security = [{ "apiKeyAuth": [], "tokenApiSax": [] }] */
	/* #swagger.description = `Relação leve das fotos do produto: codigo (para GET /produto/foto/arquivo/:codigo), seq, descricao e principal. Sem o conteúdo das imagens.` */
	cadastro.fotoListar(req, res);
});

router.post('/:id/fotos', verificarjwt, (req, res) => {
	cadastro.fotoEnviar(req, res);
});

router.put('/:id/fotos/ordem', verificarjwt, (req, res) => {
	cadastro.fotoOrdenar(req, res);
});

router.delete('/:id/fotos/:foto', verificarjwt, (req, res) => {
	cadastro.fotoRemover(req, res);
});

/* GET foto */
router.get('/foto/:id', (req, res) => {
	/* #swagger.tags = ['Compras'] */
	/* #swagger.description = `Foto principal do produto (sem token, para <img>). <code>?largura=48..1200</code> devolve a miniatura JPEG reduzida (cache no servidor); a resposta leva ETag e devolve 304 com If-None-Match da mesma versão. Sem foto: a imagem padrão, ou 404 com <code>?sem_padrao=1</code>. A listagem (GET /produto/) informa tem_foto, foto_id e qtd_fotos.` */
	produto.foto_download(req, res);
});

/* GET produto */
router.get('/:id', verificarjwt, (req, res) => {
	produto.read(req, res);
});

/* PUT produto */
router.put('/:id', verificarjwt, (req, res) => {
	cadastro.update(req, res);
});

/* POST produto */
router.post('/', verificarjwt, (req, res) => {
	cadastro.create(req, res);
});

/* POST foto */
router.post('/foto/:id_produto', verificarjwt, (req, res) => {
	produto.foto_upload(req, res);
});

/* DELETE produto */
router.delete('/:id', verificarjwt, async (req, res) => {
	cadastro.delete(req, res);
});

/* GET produto by codbarras */
router.get('/get_by_codbarras/:id', verificarjwt, (req, res) => {
	produto.read_by_codbarras(req, res);
});

/* POST upload de fotos */
router.post('/upload_fotos', verificarjwt, (req, res) => {
	produto.upload_fotos(req, res);
});

module.exports = router;
