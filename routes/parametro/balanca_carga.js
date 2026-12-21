const express = require('express');
const router = express.Router();
const verificarjwt = require('../../middlewares/verificarjwt');
const balanca = require('../../controllers/parametro/integracao_balanca');

/* Integrações > Balanças: carga de produtos para balanças etiquetadoras. A configuração da empresa fica em
   /empresa/:id/integracao_balanca; o SAX Balança (modo balança do SAX Separação) usa GET /balanca_carga,
   GET /balanca_carga/:id e POST /balanca_carga/:id/gravada com um token de integração. */

router.get('/ativa', verificarjwt, (req, res) => {
	/* #swagger.tags = ['Integrações']
	   #swagger.description = 'Se alguma empresa liberada ao usuário tem a integração com balanças ligada e uma balança ativa: { ativa }. O item &quot;Balanças&quot; do Mais ações de Produtos só aparece quando ativa (como o desktop).' */
	balanca.ativa(req, res);
});
router.get('/modelos', verificarjwt, (req, res) => {
	/* #swagger.tags = ['Integrações']
	   #swagger.description = 'Modelos de balança aceitos: { data: [{ codigo, nome, arquivos }] }. O código é o gravado pelo SAX desktop em balancas.MODELO_BALANCA.' */
	balanca.modelos(req, res);
});
router.get('/produto/:id', verificarjwt, (req, res) => {
	/* #swagger.tags = ['Integrações']
	   #swagger.description = 'Balanças do produto em cada empresa liberada com a integração ligada: { produto, empresas: [{ empresa_id, empresa_nome, tabela_preco_id, tabela_preco_nome, balancas: [{ id, modelo, modelo_nome, caminho, marcada }] }] }. Permissão 009.01.' */
	balanca.produto(req, res);
});
router.put('/produto/:id', verificarjwt, (req, res) => {
	/* #swagger.tags = ['Integrações']
	   #swagger.description = 'Grava as balanças do produto numa empresa (009.03). Corpo: empresa_id, tabela_preco_id (obrigatória com balança marcada; tabela ativa) e balancas [ids]. Lista vazia tira o produto das balanças da empresa. Cria a pendência BALANCA para o &quot;Sincronizar balanças&quot; do desktop.' */
	balanca.salvarProduto(req, res);
});
router.get('/', verificarjwt, (req, res) => {
	/* #swagger.tags = ['Integrações']
	   #swagger.description = 'Balanças ativas das empresas liberadas com a integração ligada, cada uma com a versão da carga (muda quando um produto, preço ou vínculo muda), o total de produtos, quantos ficaram de fora, os arquivos do modelo e a última gravação informada pela estação. Filtro: empresa. Permissão 433.91 (ou 1014.01 / 315.01).' */
	balanca.listar(req, res);
});
router.get('/:id', verificarjwt, (req, res) => {
	/* #swagger.tags = ['Integrações']
	   #swagger.description = 'Carga da balança: { id, modelo, caminho, versao, total, fora: [{ codigo, descricao, motivo }], arquivos: [{ nome, codificacao: latin1, conteudo (base64) }] }, nos layouts do ACBrCargaBal usado pelo desktop (linhas com CRLF). Fora da carga: produto inativo, inexistente ou sem preço na tabela do vínculo. ?produtos=1 traz também a lista de produtos. Permissão 433.91 (ou 1014.01 / 315.01).' */
	balanca.carga(req, res);
});
router.get('/:id/arquivo', verificarjwt, (req, res) => {
	/* #swagger.tags = ['Integrações']
	   #swagger.description = 'Carga da balança em .zip, com os arquivos do modelo (para copiar à mão na pasta da balança). 422 sem produtos. Permissão 433.91.' */
	balanca.arquivo(req, res);
});
router.post('/:id/gravada', verificarjwt, (req, res) => {
	/* #swagger.tags = ['Integrações']
	   #swagger.description = 'A estação informa que gravou a carga: { versao, pasta, estacao } (ou { erro } quando não conseguiu). Fica na balança como a última gravação, mostrada na tela. Permissão 433.91.' */
	balanca.gravada(req, res);
});

module.exports = router;
