const helper = require('../../utils/helper.util');
const auditoria = require('../../utils/auditoria');
const colunasGrid = require('../../utils/colunas_grid');
const parametros = require('../../utils/parametros_cliente');
const { ErroFiltro, catalogoPublico } = require('../../utils/filtro_avancado');
const { statusDoErro, MENSAGEM_OCUPADO, bancoOcupado } = require('../../utils/erro_banco');
const b = require('../../services/financeiro/baixa/banco');
const ferias = require('../../services/financeiro/ferias');

/*
 * Financeiro > Pagamentos > Férias > Controle de férias (u_consultaFerias.pas / u_cadastroFerias.pas do desktop). Só a
 * parte HTTP (permissões, parâmetros, respostas, auditoria e logs do desktop); as regras ficam em
 * services/financeiro/ferias/.
 *
 *   GET    /ferias/opcoes          departamentos, prazo do aviso, hoje e o que o usuário pode fazer (204.01)
 *   GET    /ferias/filtros         catálogo do filtro avançado
 *   GET    /ferias/colaboradores   busca de colaborador do cadastro, com a sugestão do período (204.02 ou 204.03)
 *   GET    /ferias/                listagem com o resumo (204.01; limit=-1 exporta com a 204.05)
 *   GET    /ferias/:id             lançamento com os demais períodos do colaborador (204.01)
 *   GET    /ferias/:id/aviso       dados do aviso de férias (204.05)
 *   POST   /ferias/                inclui (204.02)
 *   PUT    /ferias/:id             altera (204.03)
 *   DELETE /ferias/:ids            exclui, tudo ou nada (204.04)
 * A remuneração do colaborador só vai para quem tem a 1011.01 (Dados de RH do colaborador).
 */

const CAMINHO = 'Módulo Parâmetros e Configurações &gt; Colaboradores &gt; Busque o Vendedor &gt; Coluna de Ações &gt; Permissões de Acesso &gt; Aba Financeiro &gt; Pagamentos &gt; Férias &gt; 204 - Cadastro';
const PERMISSOES = {
	consultar: { codigo: '204.01', funcao: 'Consultar', acao: 'consultar o controle de férias' },
	novo: { codigo: '204.02', funcao: 'Novo', acao: 'lançar férias' },
	alterar: { codigo: '204.03', funcao: 'Alterar', acao: 'alterar lançamentos de férias' },
	excluir: { codigo: '204.04', funcao: 'Excluir', acao: 'excluir lançamentos de férias' },
	relatorios: { codigo: '204.05', funcao: 'Relatórios', acao: 'emitir o aviso de férias e exportar o controle de férias' },
};
const PERMISSAO_RH = '1011.01';

const LOG = {
	tabela: 'folha_ferias', entidade: 'Férias',
	rotulos: {
		colaborador: 'Colaborador', aquisicao: 'Período aquisitivo', limite: 'Data limite', gozo: 'Período de gozo', dias_ferias: 'Dias de gozo',
		abono: 'Abono pecuniário', dias_abono: 'Dias de abono', situacao: 'Situação',
	},
};

const recusa = (p) => ({
	message: `Você não tem permissão para ${p.acao}.<br><br><b>Solicite a um supervisor a liberação no caminho:</b><br><small>${CAMINHO} &gt; Marcar ${p.funcao} (${p.codigo})</small>`,
	permissao: p.codigo,
});

const tem = (req, chave) => helper.verificarPermissao(PERMISSOES[chave].codigo, req.userId);
const verRh = (req) => helper.verificarPermissao(PERMISSAO_RH, req.userId);

/** Confere uma das permissões (a primeira da lista é a da mensagem); 403 com o caminho quando nenhuma. */
async function barrar(req, res, chaves) {
	for (const k of chaves) if (await tem(req, k)) return false;
	res.status(403).json(recusa(PERMISSOES[chaves[0]]));
	return true;
}

function responderErro(res, erro, contexto) {
	if (erro instanceof ferias.ErroFerias) return res.status(erro.status).json({ message: erro.message, erros: erro.erros });
	if (erro instanceof ErroFiltro) return res.status(422).json({ message: erro.message, erros: [erro.message] });
	if (bancoOcupado(erro)) return res.status(503).json({ message: MENSAGEM_OCUPADO });
	console.error(`Controle de férias: erro ao ${contexto}:`, erro);
	return res.status(statusDoErro(erro)).json({ message: `Não foi possível ${contexto}.` });
}

/** Rota protegida: confere as permissões (qualquer uma das chaves) e padroniza o erro. */
const rota = (chaves, contexto, fn) => async (req, res) => {
	try {
		if (await barrar(req, res, chaves)) return;
		await fn(req, res);
	} catch (erro) {
		responderErro(res, erro, contexto);
	}
};

const acessoDe = async (req) => ({ verRh: await verRh(req) });
const codigoDe = (v) => Number(helper.verificarDecodificarPk(String(v ?? ''))) || 0;
const codigosDe = (v) => String(v || '').split(',').map(codigoDe).filter((x) => x > 0);

/** Parâmetros do aviso de vencimento (Parâmetros > Financeiro: controle de férias). */
async function avisos() {
	const s = await parametros.sistema().catch(() => ({}));
	const prazo = Number(s.PRAZO_DIAS_AVISO_FERIAS) || 0;
	return { ativo: String(s.ATIVAR_ALERTA_FERIAS || '').toUpperCase() === 'S', prazo, prazo_lista: prazo > 0 ? prazo : ferias.PRAZO_PADRAO };
}

async function gravarLogs(req, logs) {
	for (const [acao, texto] of logs || []) await auditoria.logDesktop(req, acao, texto);
}

const br = ferias.regras.br;
const periodo = (i, f) => (i ? `${br(i)} a ${br(f)}` : '');
const paraLog = (f) => f && ({
	colaborador: `${f.colaborador} - ${f.colaborador_nome}`, aquisicao: periodo(f.aquisicao_inicial, f.aquisicao_final), limite: br(f.data_limite),
	gozo: periodo(f.ferias_inicial, f.ferias_final), dias_ferias: String(f.dias_ferias), abono: periodo(f.abono_inicial, f.abono_final),
	dias_abono: String(f.dias_abono), situacao: f.situacao_texto,
});
const rotulo = (f) => `${f.colaborador_nome} - período ${periodo(f.aquisicao_inicial, f.aquisicao_final)}`;

module.exports.opcoes = rota(['consultar'], 'carregar as opções do controle de férias', async (req, res) => {
	const [departamentos, aviso, podeRh, novo, alterar, excluir, relatorios] = await Promise.all([
		ferias.departamentos(), avisos(), verRh(req), tem(req, 'novo'), tem(req, 'alterar'), tem(req, 'excluir'), tem(req, 'relatorios'),
	]);
	res.json({
		hoje: b.agora().data,
		departamentos, aviso, regras: { dias_ferias: ferias.regras.DIAS_FERIAS, meses_aquisitivo: ferias.regras.MESES_AQUISITIVO, meses_limite: ferias.regras.MESES_LIMITE },
		pode: { novo, alterar, excluir, relatorios, ver_rh: podeRh },
	});
});

module.exports.filtros = async function (req, res) {
	try {
		const c = ferias.catalogo;
		res.json({ campos: catalogoPublico(c.campos(), c.permitidoPara(await verRh(req))), atalhos: c.ATALHOS });
	} catch (erro) {
		responderErro(res, erro, 'carregar os filtros avançados');
	}
};

module.exports.colaboradores = rota(['novo', 'alterar'], 'buscar os colaboradores', async (req, res) => {
	res.json(await ferias.colaboradores(req.query));
});

module.exports.index = rota(['consultar'], 'carregar o controle de férias', async (req, res) => {
	if (String(req.query.limit) === '-1' && await barrar(req, res, ['relatorios'])) return;
	const acesso = await acessoDe(req);
	const permitido = ferias.catalogo.permitidoPara(acesso.verRh);
	const catalogo = ferias.catalogo.colunas();
	const pedidas = req.query.colunas ? colunasGrid.colunasValidas(catalogo, req.query.colunas, permitido) : colunasGrid.colunasPadrao(catalogo, permitido);
	const { prazo_lista: prazo } = await avisos();
	res.json(await ferias.listar(req.query, acesso, { extras: pedidas.filter((c) => catalogo[c].sql), permitido, prazo, limiteMaximo: 500 }));
});

module.exports.read = rota(['consultar'], 'carregar o lançamento de férias', async (req, res) => {
	const f = await ferias.ler(codigoDe(req.params.id), await acessoDe(req));
	if (!f) return res.status(404).json({ message: 'Lançamento de férias não encontrado.' });
	return res.json(f);
});

module.exports.aviso = rota(['relatorios'], 'gerar o aviso de férias', async (req, res) => {
	const f = await ferias.aviso(codigoDe(req.params.id), await acessoDe(req));
	if (!f) return res.status(404).json({ message: 'Lançamento de férias não encontrado.' });
	if (!f.ferias_inicial) return res.status(422).json({ message: 'O aviso de férias precisa do período de gozo. Marque o gozo antes de emitir o aviso.' });
	// Empresa do cabeçalho: a do login (o desktop usa a filial selecionada); o colaborador não tem empresa
	const e = await parametros.empresaDoLogin().catch(() => null);
	const empresa = e ? { filial: Number(e.filial) || 0, razao_social: e.razao_social || e.nome_fantasia || '', cnpj: e.cnpj || '', cidade: e.cidade || '', estado: e.estado || '' } : null;
	return res.json({ ...f, empresa });
});

async function gravar(req, res, codigo) {
	const { prazo } = await avisos();
	const r = await ferias.salvar(req.body || {}, await acessoDe(req), codigo, { prazoAviso: prazo });
	await auditoria.registrar(req, {
		...LOG, registroId: r.codigo, acao: codigo ? 'A' : 'I', antes: paraLog(r.antes), depois: paraLog(r.depois), descricao: rotulo(r.depois),
	});
	if (r.proximo) {
		const p = r.proximo;
		await auditoria.registrar(req, {
			...LOG, registroId: p.codigo, acao: 'I', depois: { colaborador: paraLog(r.depois).colaborador, aquisicao: periodo(p.inicial, p.final), limite: br(p.limite), situacao: 'Aberto' },
			descricao: `${r.depois.colaborador_nome} - próximo período aquisitivo ${periodo(p.inicial, p.final)}`,
		});
	}
	await gravarLogs(req, r.logs);
	const partes = [codigo ? 'Férias alteradas.' : 'Férias lançadas.'];
	if (r.proximo) partes.push(`Próximo período aquisitivo (${periodo(r.proximo.inicial, r.proximo.final)}) criado.`);
	if (r.ultimas_ferias) partes.push('Últimas férias atualizadas no cadastro do colaborador.');
	res.status(codigo ? 200 : 201).json({ codigo: r.codigo, situacao: r.depois.situacao, proximo: r.proximo, message: partes.join(' ') });
}

module.exports.create = rota(['novo'], 'gravar as férias', (req, res) => gravar(req, res, 0));
module.exports.update = rota(['alterar'], 'alterar as férias', (req, res) => gravar(req, res, codigoDe(req.params.id)));

module.exports.delete = rota(['excluir'], 'excluir as férias', async (req, res) => {
	const { excluidos, logs } = await ferias.excluir(codigosDe(req.params.id), await acessoDe(req));
	for (const f of excluidos) await auditoria.registrar(req, { ...LOG, registroId: f.codigo, acao: 'E', antes: paraLog(f), descricao: rotulo(f) });
	await gravarLogs(req, logs);
	res.json({ excluidos: excluidos.length, message: excluidos.length > 1 ? `${excluidos.length} lançamentos de férias excluídos.` : 'Lançamento de férias excluído.' });
});

module.exports.PERMISSOES = PERMISSOES;
