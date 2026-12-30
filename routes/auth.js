var express = require('express');
var router = express.Router();
var verificarjwt = require("../middlewares/verificarjwt");
var auth = require("../controllers/auth");

router.post('/', async (req, res) => {
    auth.auth(req, res)
});

/* POST empresa: valida o CNPJ (login com várias empresas na mesma API) */
router.post('/integracao', (req, res) => {
    /* #swagger.tags = ['Auth']
       #swagger.description = 'Token de integração (Parâmetros > Parâmetros da API, tipo Integração): troca o token por um acesso (JWT) de 1 hora. Envie o token no header <b>token-api-sax</b> (ou no corpo <code>{ token }</code>) e a empresa na URL (<code>/cnpj/&lt;cnpj&gt;/auth/integracao</code>), no header <b>x-empresa</b> ou no corpo <code>{ cnpj }</code>. Responde <code>{ auth: true, token, expira_em (segundos), usuario: { codigo, nome } }</code>; use o token no header <b>x-access-token</b> e peça outro quando a API responder 401 <code>sessao_expirada</code>. Erros: 401 (token inexistente, inativo, vencido, de aplicação ou usuário de integração inativo), 403 (IP não liberado), 429 (muitas tentativas, com Retry-After).' */
    auth.integracao(req, res);
});

router.post('/empresa', (req, res) => {
	auth.empresa(req, res);
});

/* POST restrito: "Acesso restrito" sem CNPJ — confere o login na Xkey e lista as empresas para escolher (sem login) */
router.post('/restrito', (req, res) => {
	auth.restrito(req, res);
});

/* POST xkey: login pelo e-mail e senha da Xkey (saxwebv2) com o colaborador vinculado (cad_vend.XKEY_USUARIO_ID); sem login */
router.post('/xkey', (req, res) => {
	/* #swagger.tags = ['Login']
	   #swagger.description = 'Login pelo usuário da Xkey: { email, senha }. Uma empresa: mesma resposta do POST /auth. Várias: { escolher, chave, empresas } (entrada pelo POST /auth/xkey/empresa); em cada empresa e no login direto, contador: true quando o acesso é o de contador. Sem colaborador vinculado ou bloqueado: { auth: false, sem_vinculo: true }. 503 com { fora_do_ar: true } quando a única empresa é de servidor próprio e a API dela não responde.' */
	auth.xkey(req, res);
});

/* POST xkey/empresa: entrada na empresa escolhida depois do POST /auth/xkey ({ chave, cnpj }); sem login */
router.post('/xkey/empresa', (req, res) => {
	/* #swagger.tags = ['Login']
	   #swagger.description = 'Entra na empresa escolhida: { chave (do POST /auth/xkey, 10 minutos), cnpj }. 401 chave vencida, 403 sem acesso, sem vínculo ou bloqueado, 409 servidor próprio, 503 servidor próprio fora do ar ({ fora_do_ar: true }).' */
	auth.xkeyEmpresa(req, res);
});

/* POST trocar_senha: troca obrigatória da senha vencida ou em branco, antes de entrar (sem login) */
router.post('/trocar_senha', (req, res) => {
	auth.trocarSenha(req, res);
});

/* GET permisoes */
router.get('/', verificarjwt, (req, res) => {
	auth.permisoes(req, res);
});

/* GET acesso: permissões atuais + supervisor (o SAX Web consulta a cada página, sem depender do login) */
router.get('/acesso', verificarjwt, (req, res) => {
	/* #swagger.description = 'Acesso vigente do usuário logado, consultado pelo SAX Web a cada página: <code>{ supervisor (S/N), restrito, acessado_por, permissoes: [códigos], tamanho_fonte, livraria, shopping, modulos: [contratados à parte] }</code>. <b>shopping</b>: módulo Shopping liberado à empresa (true/false; null quando não foi possível conferir).' */
	auth.acesso(req, res);
});

/* POST registro_acesso: grava no log do sistema a entrada no SAX Web (login ou troca de empresa) */
router.post('/registro_acesso', verificarjwt, (req, res) => {
	/* #swagger.tags = ['Login']
	   #swagger.description = 'Grava no log do sistema (o mesmo do desktop) a entrada do usuário logado no SAX Web, com data, hora e IP. Corpo: { troca: true } quando a entrada foi pela troca de empresa do cabeçalho. Chamado pelo SAX Web logo depois do login. Responde { ok: true }; uma falha ao gravar o log não é devolvida.' */
	auth.registrarAcesso(req, res);
});

/* GET modulos */
router.get('/modulos', verificarjwt, (req, res) => {
	auth.modulos(req, res);
});

/* GET itens */
router.get('/itens/:modulo', verificarjwt, (req, res) => {
	auth.itens(req, res);
});

/* POST alterar senha */
router.post('/alt_senha', verificarjwt, (req, res) => {
	auth.altSenha(req, res);
});

/* POST acessar_como: supervisor ou acesso restrito assume a sessão de outro colaborador (com trilha no log) */
router.post('/acessar_como', verificarjwt, (req, res) => {
	auth.acessarComo(req, res);
});

module.exports = router;
