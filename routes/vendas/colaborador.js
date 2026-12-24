var express = require('express');
var router = express.Router();
var verificarjwt = require("../../middlewares/verificarjwt");
var colaborador = require("../../controllers/vendas/colaborador");
const acoes = require('../../controllers/vendas/colaborador_acoes');

/* GET colaboradores (aberto: busca de outras telas e do aplicativo) */
router.get('/', verificarjwt, (req, res) => {
	colaborador.index(req, res);
});

/* GET catálogo do filtro avançado (antes de /:id) */
router.get('/filtros', verificarjwt, (req, res) => colaborador.filtros(req, res));

/* GET usuários da Xkey do CNPJ para o cadastro novo (antes de /:id; 003.02, supervisor ou acesso restrito) */
router.get('/xkey_usuarios', verificarjwt, (req, res) => acoes.usuariosXkey(req, res));

/* PUT perfil: o próprio usuário altera a foto e os dados pessoais (Meu perfil) */
router.put('/perfil', verificarjwt, (req, res) => colaborador.perfil(req, res));

/* Prévia e "Mais ações" da listagem (controllers/vendas/colaborador_acoes.js) */
router.get('/:id/resumo', verificarjwt, (req, res) => acoes.resumo(req, res));
router.post('/:id/senha', verificarjwt, (req, res) => acoes.senha(req, res));
router.post('/:id/bloquear', verificarjwt, (req, res) => acoes.bloquear(req, res));
router.post('/:id/desbloquear_senha', verificarjwt, (req, res) => acoes.desbloquearSenha(req, res));
/* Usuário Xkey: vínculo para o login pelo e-mail e senha da Xkey (consulta com a 003.02; alteração só supervisor ou acesso restrito) */
router.get('/:id/xkey_usuario', verificarjwt, (req, res) => {
	/* #swagger.tags = ['Vendas - Colaboradores']
	   #swagger.description = 'Usuário da Xkey vinculado ao colaborador e os usuários da Xkey ligados ao CNPJ da empresa: { disponivel, vinculo, usuarios }. Permissão 003.02 (Funcionários / Indicações, Novo); 403 sem ela, 404 colaborador inexistente.' */
	acoes.lerXkeyUsuario(req, res);
});
router.put('/:id/xkey_usuario', verificarjwt, (req, res) => {
	/* #swagger.tags = ['Vendas - Colaboradores']
	   #swagger.description = 'Altera o usuário da Xkey do colaborador, usado no login pela conta Xkey: { xkey_usuario_id } (null ou 0 tira o vínculo). Só supervisor ou acesso restrito (403). 404 colaborador inexistente, 409 usuário já vinculado a outro colaborador, 422 usuário inválido ou fora do CNPJ da empresa.' */
	acoes.gravarXkeyUsuario(req, res);
});
/* Acesso do contador: tipo de acesso e prazo (só supervisor ou acesso restrito) */
router.get('/:id/acesso_contador', verificarjwt, (req, res) => {
	/* #swagger.tags = ['Vendas - Colaboradores']
	   #swagger.description = 'Acesso do contador: { disponivel, contador, valido_ate, vencido, supervisor, xkey_vinculado }. Só supervisor ou acesso restrito (403). 404 colaborador inexistente.' */
	acoes.lerAcessoContador(req, res);
});
router.put('/:id/acesso_contador', verificarjwt, (req, res) => {
	/* #swagger.tags = ['Vendas - Colaboradores']
	   #swagger.description = 'Marca o colaborador como contador e define o último dia de acesso: { contador: S ou N, valido_ate: AAAA-MM-DD ou null }. O contador entra só pela conta Xkey (a senha do SAX é desativada), nunca é supervisor e só chama as rotas de utils/contador_rotas.js. Só supervisor ou acesso restrito (403). 404 colaborador inexistente, 409 base sem as colunas, 422 supervisor, sem usuário Xkey ou data inválida.' */
	acoes.gravarAcessoContador(req, res);
});
for (const lista of ['filiais', 'setores', 'contas', 'tabelas', 'aprovacao', 'impressao']) {
	router.get(`/:id/${lista}`, verificarjwt, (req, res) => acoes.lerLista(lista)(req, res));
	router.put(`/:id/${lista}`, verificarjwt, (req, res) => acoes.gravarLista(lista)(req, res));
}
router.get('/:id/transacoes', verificarjwt, (req, res) => acoes.transacoes(req, res));
router.put('/:id/transacoes', verificarjwt, (req, res) => acoes.gravarTransacoes(req, res));
router.get('/:id/fornecedores', verificarjwt, (req, res) => acoes.fornecedores(req, res));
router.put('/:id/fornecedores', verificarjwt, (req, res) => acoes.gravarFornecedores(req, res));
router.get('/:id/conta_corrente', verificarjwt, (req, res) => acoes.contaCorrente(req, res));
router.post('/:id/copiar_fornecedor', verificarjwt, (req, res) => acoes.copiarFornecedor(req, res));
// Históricos (observações) do colaborador: consultar 202.01, incluir 202.02, excluir 202.03
// Conta de e-mail do colaborador (orçamentos): 003.03 ou o próprio colaborador
const contaEmail = require('../../controllers/vendas/colaborador_email');
router.get('/:id/conta_email', verificarjwt, (req, res) => contaEmail.ler(req, res));
router.put('/:id/conta_email', verificarjwt, (req, res) => contaEmail.gravar(req, res));
router.post('/:id/conta_email/testar', verificarjwt, (req, res) => contaEmail.testar(req, res));
router.get('/:id/historicos', verificarjwt, (req, res) => acoes.historicos(req, res));
router.post('/:id/historicos', verificarjwt, (req, res) => acoes.incluirHistorico(req, res));
router.delete('/:id/historicos/:historico', verificarjwt, (req, res) => acoes.excluirHistorico(req, res));

/* GET colaborador */
router.get('/:id', verificarjwt, (req, res) => {
	colaborador.read(req, res);
});

/* PUT colaborador */
router.put('/:id', verificarjwt, (req, res) => {
	colaborador.update(req, res);
});

/* POST colaborador */
router.post('/', verificarjwt, (req, res) => {
	colaborador.create(req, res);
});

/* DELETE colaborador */
router.delete('/:id', verificarjwt, async (req, res) => {
	colaborador.delete(req, res);
});

module.exports = router;
