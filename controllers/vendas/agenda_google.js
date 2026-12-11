const auditoria = require('../../utils/auditoria');
const bancoEmpresa = require('../../utils/banco_empresa');
const contexto = require('../../utils/contexto_requisicao');
const empresasCnpj = require('../../services/geral/empresa_cnpj');
const { google } = require('../../services/vendas/agenda');

/*
 * Agenda > Google Agenda: retorno do OAuth (GET /google_agenda/retorno, público). O resto das rotas fica em
 * controllers/vendas/agenda.js.
 *
 * 1. confere a assinatura e a validade do state; 2. entra no banco da empresa do state; 3. troca o código pelo
 * acesso (PKCE) e grava cifrado na conta do colaborador; 4. auditoria em nome de quem conectou; 5. sincroniza sem
 * esperar; 6. volta à tela da agenda (ou mostra uma página simples).
 */

const S = google.seguranca;

function pagina(res, status, titulo, mensagem) {
	const esc = (t) => String(t).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
	res.status(status).type('html').send(`<!doctype html><html lang="pt-br"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1">
<title>${esc(titulo)}</title><style>body{font-family:Arial,sans-serif;background:#f4f6f8;color:#1f2d3a;margin:0;padding:32px 16px}
main{max-width:520px;margin:0 auto;background:#fff;border-radius:12px;padding:24px;box-shadow:0 1px 4px rgba(0,0,0,.08)}h1{font-size:20px;margin:0 0 12px}</style></head>
<body><main><h1>${esc(titulo)}</h1><p>${esc(mensagem)}</p><p>Pode fechar esta janela e voltar ao MaestriaTech.</p></main></body></html>`);
}

function voltar(res, dados, ok, mensagem) {
	if (dados && dados.retorno && S.urlSegura(dados.retorno)) {
		const u = new URL(dados.retorno);
		u.searchParams.set('google', ok ? 'ok' : 'erro');
		u.searchParams.set('mensagem', String(mensagem).slice(0, 200));
		return res.redirect(302, u.toString());
	}
	return pagina(res, ok ? 200 : 400, ok ? 'Google Agenda conectado' : 'Não foi possível conectar', mensagem);
}

module.exports.retorno = async function (req, res) {
	const q = req.query || {};
	let dados;
	try {
		dados = S.conferirState(q.state);
	} catch (erro) {
		return pagina(res, 400, 'Não foi possível conectar', erro.message);
	}
	if (q.error) {
		return voltar(res, dados, false, String(q.error) === 'access_denied' ? 'A autorização foi recusada no Google.' : 'O Google não concluiu a autorização. Tente de novo.');
	}

	const executar = async () => {
		try {
			const s = google.servico;
			if (!(await s.disponivel()) || !(await s.integracaoAtiva())) {
				return voltar(res, dados, false, 'A integração Google Agenda não está ativada nesta empresa.');
			}
			const token = await google.cliente.trocarCodigo(q.code, dados);
			const r = await s.gravarConexao(dados.usuario, token, dados.usuario);
			req.userId = dados.usuario; // a auditoria é em nome de quem conectou (o retorno chega sem a sessão do SAX)
			await auditoria.registrar(req, {
				tabela: 'agenda_google_conta', entidade: 'Google Agenda', registroId: r.depois.id, acao: r.antes ? 'A' : 'I',
				antes: s.paraHistorico(r.antes), depois: s.paraHistorico(r.depois), rotulos: s.ROTULOS, descricao: `Google Agenda conectado (${r.depois.email || 'conta Google'})`,
			});
			s.sincronizarDepois([dados.usuario]);
			return voltar(res, dados, true, `Google Agenda conectado${r.depois.email ? ` (${r.depois.email})` : ''}. Os compromissos estão sendo enviados para o Google.`);
		} catch (erro) {
			const conhecido = erro instanceof S.ErroGoogle;
			if (!conhecido) console.error('Erro no retorno do Google Agenda:', erro && (erro.message || erro));
			return voltar(res, dados, false, conhecido ? erro.message : 'Erro ao gravar a ligação com o Google Agenda.');
		}
	};

	if (!bancoEmpresa.multiEmpresa()) return executar();
	try {
		const empresa = await empresasCnpj.localizar(dados.cnpj);
		req.empresa = empresa;
		return contexto.executar({ empresa, userId: dados.usuario }, executar);
	} catch (erro) {
		return voltar(res, dados, false, 'Não foi possível identificar a empresa da autorização.');
	}
};
