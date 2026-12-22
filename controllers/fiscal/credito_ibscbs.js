const helper = require('../../utils/helper.util');
const auditoria = require('../../utils/auditoria');
const colunasGrid = require('../../utils/colunas_grid');
const { ErroFiltro, catalogoPublico } = require('../../utils/filtro_avancado');
const creditos = require('../../services/fiscal/credito_ibscbs');
const credencialCbs = require('../../services/fiscal/credencial_cbs');

/*
 * Contábil e Escrita > Créditos de CBS/IBS: só a parte HTTP (permissão, leitura da requisição, auditoria e resposta).
 * Regras em services/fiscal/credito_ibscbs. Rotas /credito_ibscbs. Permissão 1052.
 */

const CAMINHO = 'Cadastros &gt; Colaboradores &gt; Busque o Vendedor &gt; Coluna de Ações &gt; Permissões de Acesso &gt; Aba Contábil e Escrita &gt; Escrita Fiscal &gt; Relatórios &gt; 1052 - Créditos de CBS/IBS';
const FUNCOES = {
	'1052.01': ['Consultar', 'consultar os créditos de CBS/IBS'],
	'1052.02': ['Buscar na Receita', 'buscar os créditos na Receita'],
	'1052.03': ['Importar arquivo', 'importar o arquivo do IBS'],
	'1052.04': ['Marcar sem direito a crédito', 'marcar documentos sem direito a crédito'],
	'1052.06': ['Configurar credencial da Receita', 'configurar a credencial da Receita'],
};
const LIMITE_ARQUIVO = 30 * 1024 * 1024;
const LOG_DOC = { tabela: 'credito_ibscbs_documento', entidade: 'Crédito de CBS/IBS', rotulos: { sem_direito: 'Sem direito a crédito', motivo: 'Motivo' } };
const LOG_CONFIG = {
	tabela: 'credito_ibscbs_configuracao', entidade: 'Credencial da Receita (CBS)',
	rotulos: { ambiente_rotulo: 'Ambiente', agendado: 'Busca diária', credencial: 'Credencial', teste: 'Teste da credencial', producao: 'Confirmação da produção' },
};
const LOG_VALIDACAO = {
	tabela: 'cbs_validacao', entidade: 'Validação da integração da CBS', rotulos: { base: 'CNPJ (raiz)', ambiente: 'Ambiente', modo: 'Modo', situacao: 'Situação' },
};
// Campos do erro que vão na resposta (a tela age por eles)
const EXTRAS_ERRO = ['confirmar_producao', 'teste', 'validacao', 'desligado', 'restrito', 'sem_restrita', 'licenca', 'licenca_indisponivel'];

async function permitido(req, res, codigo) {
	if (await helper.verificarPermissao(codigo, req.userId)) return true;
	const [funcao, acao] = FUNCOES[codigo];
	res.status(403).json({ message: `Você não tem permissão para ${acao}.<br><br><b>Solicite a um supervisor a liberação no caminho:</b><br><small>${CAMINHO} &gt; Marcar ${funcao} (${codigo})</small>`, permissao: codigo });
	return false;
}

function responderErro(res, erro, contexto) {
	if (erro instanceof ErroFiltro) return res.status(422).json({ message: erro.message, erros: [erro.message] });
	if (erro && erro.status >= 400 && erro.status < 600) {
		const extras = Object.fromEntries(EXTRAS_ERRO.filter((k) => erro[k] !== undefined).map((k) => [k, erro[k]]));
		return res.status(erro.status).json({ message: erro.message, erros: erro.erros || [erro.message], ...extras, ...(erro.semScript ? { sem_script: true } : {}) });
	}
	console.error(`Créditos de CBS/IBS: erro ao ${contexto}:`, erro);
	return res.status(500).json({ message: `Não foi possível ${contexto}.` });
}

/** Handler com a permissão e o tratamento de erro. */
const rota = (codigo, contexto, rotina) => async (req, res) => {
	if (!await permitido(req, res, codigo)) return;
	try { res.json(await rotina(req)); } catch (erro) { responderErro(res, erro, contexto); }
};

const invalido = (mensagem) => new creditos.estrutura.ErroCredito(422, mensagem);

module.exports.filtros = async function (req, res) {
	try {
		const e = await creditos.estrutura.exigir();
		const opcoes = creditos.catalogo.opcoes();
		const campos = catalogoPublico(creditos.catalogo.campos(creditos.consulta.tributoDe(req.query.tributo), e)).map((c) => (opcoes[c.campo] ? { ...c, opcoes: opcoes[c.campo] } : c));
		res.json({ campos, atalhos: creditos.catalogo.ATALHOS });
	} catch (erro) { responderErro(res, erro, 'carregar os filtros avançados'); }
};

module.exports.index = rota('1052.01', 'carregar os créditos', async (req) => {
	const catalogo = creditos.catalogo.colunas(creditos.consulta.tributoDe(req.query.tributo), await creditos.estrutura.exigir());
	const pedidas = req.query.colunas ? colunasGrid.colunasValidas(catalogo, req.query.colunas) : colunasGrid.colunasPadrao(catalogo);
	return creditos.consulta.listar(req, req.query, { extras: pedidas.filter((c) => catalogo[c].sql) });
});

module.exports.read = rota('1052.01', 'carregar o documento', (req) => creditos.consulta.detalhe(req, Number(req.params.id), req.query));

/** Empresas liberadas e a situação das buscas (topo da tela). */
module.exports.estado = rota('1052.01', 'carregar a situação das buscas', async (req) => ({
	empresas: await creditos.consulta.empresas(req), bases: await creditos.receita.estado(req),
}));

module.exports.buscas = rota('1052.01', 'carregar o histórico das buscas', async (req) => ({ data: await creditos.receita.historico(req, req.query.limit) }));

/** POST { de, ate, apos } — um lote da leitura dos XML; a tela repete até restantes = 0. */
module.exports.sincronizar = rota('1052.01', 'ler o XML das notas', (req) => {
	const corpo = req.body || {};
	const { de, ate } = creditos.consulta.periodo(corpo);
	if (ate < de) throw invalido('A data final é menor que a inicial.');
	return creditos.sincronizacao.sincronizar({ de, ate, apos: corpo.apos });
});

/** POST { ids } — lê de novo o XML (produto marcado depois como uso pessoal, XML trocado). */
module.exports.reler = rota('1052.01', 'ler o XML de novo', async (req) => {
	const docs = await creditos.consulta.lerDocumentos(req, (req.body || {}).ids);
	const notas = docs.map((d) => d.nota).filter(Boolean);
	if (!notas.length) throw invalido('Nenhum dos documentos tem nota lançada no MaestriaTech.');
	const lidas = await creditos.sincronizacao.relerNotas(notas);
	return { lidas, message: lidas === 1 ? 'XML lido de novo.' : `${lidas} documentos lidos de novo.` };
});

/** POST { ids, marcar: true|false, motivo } */
module.exports.semDireito = rota('1052.04', 'marcar os documentos', async (req) => {
	const corpo = req.body || {};
	const marcar = corpo.marcar === true || corpo.marcar === 'S';
	const r = await creditos.consulta.marcarSemDireito(req, corpo.ids, marcar, corpo.motivo);
	for (const d of r.mudam) {
		await auditoria.registrar(req, {
			...LOG_DOC, registroId: d.id, acao: 'A', descricao: `${d.modelo_rotulo || 'Nota'} ${d.numero} de ${d.emitente}`,
			antes: { sem_direito: d.sem_direito_manual ? 'Sim' : 'Não', motivo: d.sem_direito_motivo }, depois: { sem_direito: marcar ? 'Sim' : 'Não', motivo: r.motivo },
		});
	}
	const n = r.mudam.length;
	return { alterados: n, message: n ? `${n} ${n === 1 ? 'documento' : 'documentos'} ${marcar ? (n === 1 ? 'marcado' : 'marcados') : (n === 1 ? 'desmarcado' : 'desmarcados')}.` : 'Nada mudou: os documentos já estavam assim.' };
});

module.exports.buscar = rota('1052.02', 'buscar os créditos na Receita', async (req) => {
	const r = await creditos.receita.solicitar(String((req.body || {}).base || ''), { req });
	return { ...r, message: 'Solicitação enviada. A Receita prepara o arquivo e a tela atualiza quando ele chegar.' };
});

module.exports.verificar = rota('1052.01', 'conferir a busca', async (req) => {
	const id = Number(req.params.id) || 0;
	if (!await creditos.receita.pertence(req, id)) throw new creditos.estrutura.ErroCredito(404, 'Busca não encontrada.');
	return creditos.receita.verificar(id);
});

/** POST { base, nome, conteudo (base64) } — arquivo do IBS, .json ou .zip. */
module.exports.importar = rota('1052.03', 'importar o arquivo', async (req) => {
	const { base, nome, conteudo } = req.body || {};
	const c = await creditos.configuracao.ler(req, base);
	if (!/\.(json|zip)$/i.test(String(nome || ''))) throw invalido('Escolha o arquivo .json ou .zip baixado do portal do IBS.');
	const buf = Buffer.from(String(conteudo || '').replace(/^data:[^,]*,/, ''), 'base64');
	if (!buf.length) throw invalido('O arquivo está vazio.');
	if (buf.length > LIMITE_ARQUIVO) throw invalido('O arquivo passa de 30 MB. Baixe um período menor no portal.');
	const r = await creditos.oficial.importarIbs({ base: c.base, nome, conteudo: buf, usuario: req.userId });
	return { ...r, message: `Arquivo importado: ${r.documentos} ${r.documentos === 1 ? 'documento' : 'documentos'}${r.novosNaLista ? `, ${r.novosNaLista} ainda sem nota no MaestriaTech` : ''}.` };
});

module.exports.configuracoes = rota('1052.06', 'carregar a configuração', async (req) => ({
	bases: await credencialCbs.tela.completar(await creditos.configuracao.listar(req)), cifra: creditos.configuracao.cifraDisponivel(),
	liberado: require('../../services/fiscal/credito_ibscbs/cliente').liberado(), agendado: creditos.cron.ligado(),
}));

const dataHora = (v) => (v ? `${String(v).slice(8, 10)}/${String(v).slice(5, 7)}/${String(v).slice(0, 4)} ${String(v).slice(11, 16)}` : '');
/** Teste da credencial no log: "Aceita pela Receita em 22/12/2026 10:00" (vazio sem teste). */
const textoTeste = (t) => (t ? `${t.rotulo} em ${dataHora(t.em)}${t.resultado === 'ACEITA' ? '' : ` (${t.mensagem})`}`.slice(0, 250) : '');
const paraLog = (t, trocada) => ({
	ambiente_rotulo: t.ambiente_rotulo, agendado: t.agendado ? 'Sim' : 'Não', credencial: t.possui_credencial ? (trocada ? 'Gravada (nova)' : 'Gravada') : 'Sem credencial',
	...(t.teste !== undefined ? { teste: textoTeste(t.teste) } : {}),
	...(t.producao_confirmada_em !== undefined ? { producao: t.producao_confirmada_em ? `Confirmada por ${t.producao_confirmada_por || 'usuário'} em ${dataHora(t.producao_confirmada_em)}` : '' } : {}),
});

async function auditarConfiguracao(req, base, r) {
	await auditoria.registrar(req, { ...LOG_CONFIG, registroId: base, acao: 'A', descricao: `CNPJ ${base} - ${r.depois.nome}`, antes: paraLog(r.antes), depois: paraLog(r.depois, r.credencialTrocada) });
}

/**
 * PUT { client_id, client_secret, ambiente, agendado, confirmar_producao }. Credencial nova é testada antes (recusada: 422
 * sem gravar; sem resposta: grava com o aviso); trocar para PRODUCAO pede confirmar_producao (422 com o aviso).
 */
module.exports.gravarConfiguracao = rota('1052.06', 'gravar a configuração', async (req) => {
	const base = String(req.params.base);
	const r = await credencialCbs.gravacao.gravar(req, base, req.body || {});
	await auditarConfiguracao(req, base, r);
	return { ...r.depois, ...(r.teste ? { teste: r.teste } : {}), aviso: r.aviso || null, message: r.aviso ? 'Configuração gravada, sem confirmar a credencial com a Receita.' : 'Configuração gravada.' };
});

/** POST { client_id, client_secret } (opcional): testa só o token. Sem corpo, testa a gravada e grava o resultado. */
module.exports.testarCredencial = rota('1052.06', 'testar a credencial', async (req) => {
	const base = String(req.params.base);
	const r = await credencialCbs.teste.testarRaiz(req, base, req.body || {});
	if (r.gravada) {
		await auditoria.registrar(req, {
			...LOG_CONFIG, registroId: base, acao: 'A', descricao: `CNPJ ${base} - ${r.nome}`, antes: { teste: textoTeste(r.antes) }, depois: { teste: textoTeste(r.resultado) },
		});
	}
	return { ...r.resultado, gravada: r.gravada, message: r.resultado.mensagem };
});

const SO_SUPERVISOR = 'Só um supervisor (ou o acesso restrito) pode validar a integração com a Receita.<br><br><b>Peça a um supervisor para rodar a validação</b> em Contábil e Escrita &gt; Créditos de CBS/IBS &gt; Configurar.';
const ehSupervisor = (req) => helper.ehSupervisor(req.supervisor) || req.restrito === true;

/**
 * POST: só supervisor ou acesso restrito (não há permissão para isso), credencial gravada, uma por vez. Corpo { modo }:
 * PRODUCAO_RESTRITA (padrão, só na produção restrita) ou PRODUCAO_LEITURA (só Acesso restrito, só na Produção, depois de
 * uma validação concluída na produção restrita; sem DARF).
 */
module.exports.iniciarValidacao = async (req, res) => {
	if (!ehSupervisor(req)) return res.status(403).json({ message: SO_SUPERVISOR, supervisor: true });
	try {
		const base = String(req.params.base);
		const r = await credencialCbs.validacao.iniciar(req, base, { modo: (req.body || {}).modo });
		await auditoria.registrar(req, {
			...LOG_VALIDACAO, registroId: r.id, acao: 'I', descricao: `CNPJ ${r.base} - ${r.nome}`,
			depois: { base: r.base, ambiente: r.ambiente === 'PRODUCAO' ? 'Produção' : 'Produção restrita', modo: r.modo === 'PRODUCAO_LEITURA' ? 'Produção (somente leitura)' : 'Produção restrita', situacao: 'Em andamento' },
		});
		return res.json({ id: r.id, modo: r.modo || 'PRODUCAO_RESTRITA', message: 'Validação iniciada. Ela roda em segundo plano: acompanhe os passos aqui e o aviso chega no sino ao terminar.' });
	} catch (erro) { return responderErro(res, erro, 'iniciar a validação'); }
};

/** Última validação com os passos (sem as respostas); nunca validou: { id: null, passos: [] }. */
module.exports.validacao = rota('1052.06', 'carregar a validação', async (req) => (await credencialCbs.validacao.ultima(req, String(req.params.base))) || { id: null, situacao: null, passos: [] });

/** Relatório para baixar (arquivo validacao-cbs-<raiz>-<id>.json). */
module.exports.relatorioValidacao = async (req, res) => {
	if (!await permitido(req, res, '1052.06')) return;
	try {
		const r = await credencialCbs.validacao.relatorio(req, String(req.params.base), Number(req.params.id));
		res.set('Content-Disposition', `attachment; filename="validacao-cbs-${r.base}-${r.validacao.id}.json"`);
		res.json(r);
	} catch (erro) { responderErro(res, erro, 'gerar o relatório da validação'); }
};

module.exports.removerCredencial = rota('1052.06', 'remover a credencial', async (req) => {
	const base = String(req.params.base);
	const r = await creditos.configuracao.removerCredencial(req, base);
	// O teste e a validade eram da credencial removida (script_credencial_cbs)
	await credencialCbs.teste.limpar(base);
	await auditarConfiguracao(req, base, r);
	const [depois] = await credencialCbs.tela.completar([await creditos.configuracao.ler(req, base)]);
	return { ...depois, message: 'Credencial removida.' };
});
