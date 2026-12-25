const { QueryTypes } = require('sequelize');
const principal = require('../../databases/sq_principal');
const bancoEmpresa = require('../../utils/banco_empresa');
const helper = require('../../utils/helper.util');
const auditoria = require('../../utils/auditoria');
const filiais = require('../../utils/filiais_usuario');
const competenciaFiltros = require('./competencia_filtros');
const motor = require('../../services/sped_fiscal/motor');
const leiaute = require('../../services/sped_fiscal/leiaute');
const geracao = require('../../services/sped_fiscal/geracao');
const execucao = require('../../services/sped_fiscal/execucao');
const validacao = require('../../services/sped_fiscal/validacao');
const blocoH = require('../../services/sped_fiscal/blocoH');
const opcoesTela = require('../../services/sped_fiscal/opcoes_tela');
const { notasExportacao } = require('../../services/sped_fiscal/bloco1_informados');
const filtrosSped = require('./sped_fiscal_filtros');
const recibos = require('../../services/contabil/sped_recibo');

/*
 * Contábil e Escrita > Escrita fiscal > SPED Fiscal (EFD ICMS/IPI) no SAX Web: só a parte HTTP (permissão, leitura da
 * requisição, resposta e auditoria). Motor e regras em services/sped_fiscal/ (docs/sped_fiscal/motor.md).
 *
 * Permissão: 383.01 (383 - Sped Fiscal e Sped Pis/Cofins, "Acessar", a mesma do Gerar SPED Fiscal do desktop) em
 * todas as rotas, inclusive as consultas (o arquivo traz o movimento fiscal inteiro da empresa); marcar como
 * transmitida exige também a 383.03 (função nova do SAX Web, scripts_banco/script_sped_transmitida_permissao.sql).
 * A 383.02 ("Excuir") não é usada: o histórico das gerações não é apagado (decisão 14).
 * Empresas: só as liberadas ao usuário (Colaboradores > Liberação de filial); geração de empresa não liberada responde 404.
 * Auditoria: geração (inclusão) e marcação de transmitida (alteração) em log_alteracao, tabela sped_geracao.
 */

const PRI = bancoEmpresa.banco('principal');
const CAMINHO = 'Módulo Parâmetros e Configurações &gt; Colaboradores &gt; Busque o Vendedor &gt; Coluna de Ações &gt; Permissões de Acesso &gt; Aba Contábil e Escrita &gt; Escrita Fiscal &gt; Sped Fiscal/Pis e Cofins &gt; 383 - Sped Fiscal e Sped Pis/Cofins &gt; Marcar Acessar (383.01)';
const PERMISSAO = { codigo: '383.01', caminho: CAMINHO, acao: 'gerar o SPED Fiscal' };
const PERMISSAO_TRANSMITIDA = {
	codigo: '383.03',
	caminho: CAMINHO.replace('Marcar Acessar (383.01)', 'Marcar "Marcar como transmitida" (383.03)'),
	acao: 'marcar o SPED Fiscal como transmitido',
};
const NAO_LIBERADA = 'Empresa não encontrada ou não liberada para você.';
const LOG = {
	tabela: 'sped_geracao', entidade: 'SPED Fiscal',
	rotulos: { empresa: 'Empresa', periodo: 'Período', finalidade: 'Finalidade', situacao: 'Situação', data_transmissao: 'Data da transmissão', recibo: 'Recibo', arquivo: 'Arquivo' },
};
const FINALIDADES = { 0: 'Original', 1: 'Substituto' };
const texto = (v) => String(v ?? '').trim();
const doisDig = (n) => String(n).padStart(2, '0');

async function barrarSemPermissao(req, res, permissao = PERMISSAO) {
	if (await helper.verificarPermissao(permissao.codigo, req.userId)) return null;
	return res.status(403).json({
		message: `Você não tem permissão para ${permissao.acao}.<br><br><b>Solicite a um supervisor a liberação no caminho:</b><br><small>${permissao.caminho}</small>`,
		permissao: permissao.codigo,
	});
}

function responderErro(res, erro, contexto) {
	if (erro instanceof geracao.ErroGeracao || (erro && [404, 409, 422].includes(erro.status))) return res.status(erro.status).json({ message: erro.message });
	if (erro && erro.tipo === 'leiaute') return res.status(422).json({ message: erro.message });
	if (erro && erro.status === 401) return res.status(401).json({ message: erro.message });
	if (erro && /Período inválido/.test(erro.message || '')) return res.status(422).json({ message: 'Período inválido: informe o ano e o mês.' });
	console.error(`SPED Fiscal: erro ao ${contexto}:`, erro);
	return res.status(500).json({ message: `Erro ao ${contexto}.` });
}

/** Empresa e período da requisição (corpo ou query). */
async function lerAlvo(req, origem) {
	const filial = Number(origem.filial ?? origem.empresa);
	const ano = Number(origem.ano);
	const mes = Number(origem.mes);
	if (!Number.isInteger(filial) || filial <= 0) throw Object.assign(new Error('Informe a empresa.'), { status: 422 });
	motor.periodo(ano, mes);
	if (!await filiais.liberada(req, filial)) throw Object.assign(new Error(NAO_LIBERADA), { status: 404 });
	const [e] = await principal.query(`SELECT FILIAL FROM ${PRI}.empresas WHERE FILIAL = :filial`, { replacements: { filial }, type: QueryTypes.SELECT });
	if (!e) throw Object.assign(new Error(NAO_LIBERADA), { status: 404 });
	return { filial, ano, mes };
}

// Opções aceitas da tela (o resto é ignorado), com os tipos conferidos
const BOOLEANAS = ['apuracaoIpi', 'notasServico', 'regimeST', 'gerarC176', 'gerarC101', 'gerarC120', 'documentosReferenciados', 'creditoPresumido', 'denegadas', 'informarPisCofins', 'gerarCiap', 'gerarBlocoK', 'ttd478'];
const LISTAS = ['ajustesApuracao', 'informacoesAdicionais', 'ajustesSt', 'ajustesDifal', 'ajustesIpi', 'documentosPapel', 'ufsSubstituto', 'exportacoes', 'valoresAgregados'];
function lerOpcoes(bruto = {}) {
	const o = {};
	for (const k of BOOLEANAS) if (bruto[k] !== undefined) o[k] = bruto[k] === true || bruto[k] === 'S' || bruto[k] === 1 || bruto[k] === '1' || bruto[k] === 'true';
	for (const k of LISTAS) if (Array.isArray(bruto[k])) o[k] = bruto[k].slice(0, 500);
	if (['A', 'B', 'C'].includes(texto(bruto.perfil).toUpperCase())) o.perfil = texto(bruto.perfil).toUpperCase();
	if (/^\d{2}$/.test(texto(bruto.clasEstabInd))) o.clasEstabInd = texto(bruto.clasEstabInd);
	for (const k of ['saldoCredorAnterior', 'aliquotaInterna']) if (bruto[k] !== undefined && bruto[k] !== null && bruto[k] !== '') o[k] = Math.max(0, Number(bruto[k]) || 0);
	if (bruto.saldosAnteriores && typeof bruto.saldosAnteriores === 'object') o.saldosAnteriores = bruto.saldosAnteriores;
	if (bruto.codigosReceita && typeof bruto.codigosReceita === 'object') o.codigosReceita = bruto.codigosReceita;
	if (bruto.subApuracoes && typeof bruto.subApuracoes === 'object') o.subApuracoes = bruto.subApuracoes;
	if (bruto.contador && typeof bruto.contador === 'object') o.contador = bruto.contador;
	if (Number(bruto.inventario) > 0) o.inventario = Number(bruto.inventario);
	if (Number(bruto.inventarioSt) > 0) o.inventarioSt = Number(bruto.inventarioSt);
	if (/^0[1-5]$/.test(texto(bruto.motivoInventario))) o.motivoInventario = texto(bruto.motivoInventario);
	if (Number(bruto.contaInventario) > 0) o.contaInventario = Number(bruto.contaInventario);
	if (/^\d{2,4}$/.test(texto(bruto.cstInventario))) o.cstInventario = texto(bruto.cstInventario);
	return o;
}

/** GET /contabil_sped_fiscal/opcoes?filial=&ano=&mes= — empresas, período sugerido, contador, parâmetros, inventários e versão do leiaute. */
module.exports.opcoes = async function (req, res) {
	try {
		if (await barrarSemPermissao(req, res)) return;
		const hoje = new Date(new Date().toLocaleString('en-US', { timeZone: 'America/Sao_Paulo' }));
		const anterior = new Date(hoje.getFullYear(), hoje.getMonth() - 1, 1);
		const empresas = await competenciaFiltros.empresas(req);
		const ano = Number(req.query.ano) || anterior.getFullYear();
		const mes = Number(req.query.mes) || anterior.getMonth() + 1;
		const filial = Number(req.query.filial || req.query.empresa) || (empresas[0] && empresas[0].valor);
		const saida = { empresas, ano, mes, filial: filial || null, finalidades: [{ valor: '0', texto: 'Original' }] };
		if (!filial) return res.json(saida);
		const alvo = await lerAlvo(req, { filial, ano, mes });
		const { dtIni, dtFin } = motor.periodo(ano, mes);
		let versao = null;
		try { versao = leiaute.versaoPorData(dtIni); } catch (e) { saida.aviso_leiaute = e.message; }
		const [e] = await principal.query(`SELECT ESTADO, NOME_CON, CPF_CON, CRC_CON, CNPJ_CON, CEP_CON, END_CON, NUM_CON, COM_CON, BAI_CON, TEL_CON, FAX_CON, EMA_CON, COD_CIDCON_IBGE
			FROM ${PRI}.empresas WHERE FILIAL = :filial`, { replacements: { filial: alvo.filial }, type: QueryTypes.SELECT });
		const parametros = await motor.lerParametros(alvo.filial);
		const historico = await geracao.listar({ filial: alvo.filial, ano, mes, limite: 20 });
		const ultima = historico.linhas[0] ? await geracao.ler(historico.linhas[0].ID) : null;
		const temOriginal = historico.linhas.some((g) => String(g.FINALIDADE) === '0' && ['C', 'T'].includes(g.SITUACAO));
		const temTransmitida = historico.linhas.some((g) => g.SITUACAO === 'T');
		Object.assign(saida, {
			versao_leiaute: versao,
			uf: e ? texto(e.ESTADO).toUpperCase() : '',
			contador: e ? {
				nome: texto(e.NOME_CON), cpf: texto(e.CPF_CON), crc: texto(e.CRC_CON), cnpj: texto(e.CNPJ_CON), cep: texto(e.CEP_CON), endereco: texto(e.END_CON),
				numero: texto(e.NUM_CON), complemento: texto(e.COM_CON), bairro: texto(e.BAI_CON), fone: texto(e.TEL_CON), fax: texto(e.FAX_CON), email: texto(e.EMA_CON),
				codMun: texto(e.COD_CIDCON_IBGE),
			} : null,
			parametros,
			inventarios: (await blocoH.encerrados(alvo.filial)).map((i) => ({ ...i, codigo: Number(i.codigo), itens: Number(i.itens), valor: Number(i.valor) })),
			finalidades: [
				...(temTransmitida ? [] : [{ valor: '0', texto: 'Original' }]),
				...(temOriginal ? [{ valor: '1', texto: 'Substituto' }] : []),
			],
			geracoes_do_periodo: historico.linhas.map(resumoGeracao),
			motivos_inventario: Object.entries(blocoH.MOTIVOS).map(([valor, t]) => ({ valor, texto: `${valor} - ${t}` })),
			opcoes_geracao: opcoesTela.catalogo(e ? texto(e.ESTADO).toUpperCase() : ''),
			padroes: opcoesTela.padroes(parametros, ultima && ultima.OPCOES),
			notas_exportacao: await notasExportacao(alvo.filial, dtFin),
			espelho: await situacaoEspelho(alvo.filial, ano, mes),
			periodos: await periodosDaEmpresa(alvo.filial, ano, mes),
			pode_transmitir: !!await helper.verificarPermissao(PERMISSAO_TRANSMITIDA.codigo, req.userId),
		});
		res.json(saida);
	} catch (erro) {
		responderErro(res, erro, 'carregar as opções do SPED Fiscal');
	}
};

/** Sincronização do espelho fiscal no período: { notas_no_espelho, notas_pendentes, ctes_pendentes, sincronizado, mensagem }. */
async function situacaoEspelho(filial, ano, mes) {
	const { dtIni, dtFin } = motor.periodo(ano, mes);
	const p = await validacao.pendentesEspelho(filial, dtIni, dtFin);
	const sincronizado = !p.notas && !p.ctes;
	let mensagem = null;
	if (!sincronizado) mensagem = `${[p.notas ? `${p.notas} nota(s)` : '', p.ctes ? `${p.ctes} CT-e` : ''].filter(Boolean).join(' e ')} do faturamento ainda não estão no espelho fiscal: sincronize em Contábil e Escrita > Espelho fiscal antes de gerar.`;
	else if (!p.noEspelho) mensagem = 'Não há notas no espelho fiscal neste período: o arquivo sai sem movimento.';
	return { notas_no_espelho: p.noEspelho, notas_pendentes: p.notas, ctes_pendentes: p.ctes, sincronizado, mensagem };
}

/**
 * Os 24 meses até o escolhido (do mais novo para o mais antigo), com a situação do último arquivo de cada um
 * (transmitida tem prioridade), para a tela mostrar os arquivos por período.
 */
async function periodosDaEmpresa(filial, ano, mes) {
	const fim = Number(ano) * 12 + Number(mes) - 1;
	const inicio = fim - 23;
	const linhas = await principal.query(`SELECT ANO, MES, SITUACAO, FINALIDADE, ID FROM ${PRI}.sped_geracao
		WHERE FILIAL = :filial AND (ANO * 12 + MES - 1) BETWEEN :inicio AND :fim ORDER BY ID DESC`,
	{ replacements: { filial, inicio, fim }, type: QueryTypes.SELECT });
	const saida = [];
	for (let k = fim; k >= inicio; k--) {
		const a = Math.floor(k / 12);
		const m = (k % 12) + 1;
		const doMes = linhas.filter((l) => Number(l.ANO) === a && Number(l.MES) === m);
		const transmitida = doMes.find((l) => l.SITUACAO === 'T');
		const ultima = transmitida || doMes.find((l) => ['C', 'P', 'E'].includes(l.SITUACAO)) || null;
		saida.push({
			ano: a, mes: m, texto: `${doisDig(m)}/${a}`, geracoes: doMes.length,
			situacao: ultima ? ultima.SITUACAO : null, situacao_nome: ultima ? geracao.SITUACOES[ultima.SITUACAO] : 'Não gerado',
			transmitido: !!transmitida, id: ultima ? Number(ultima.ID) : null,
		});
	}
	return saida;
}

/** POST /contabil_sped_fiscal/validar { filial, ano, mes, finalidade, opcoes } — validação prévia (não grava nada). */
module.exports.validar = async function (req, res) {
	try {
		if (await barrarSemPermissao(req, res)) return;
		const b = req.body || {};
		const alvo = await lerAlvo(req, b);
		const v = await validacao.validar({ ...alvo, opcoes: { ...lerOpcoes(b.opcoes), finalidade: String(b.finalidade ?? '0') === '1' ? '1' : '0' } });
		const r = v.resultado;
		res.json({
			bloqueios: v.bloqueios, avisos: v.avisos, pode_gerar: !v.bloqueios.length,
			resumo: { linhas: r.qtdLinhas, versao_leiaute: r.codVer, perfil: r.perfil, registros: r.totais, documentos: r.resumo, apuracao: r.apuracao },
		});
	} catch (erro) {
		responderErro(res, erro, 'validar o SPED Fiscal');
	}
};

/** POST /contabil_sped_fiscal/gerar { filial, ano, mes, finalidade, opcoes } — abre a geração (202 com o id) e gera em segundo plano. */
module.exports.gerar = async function (req, res) {
	try {
		if (await barrarSemPermissao(req, res)) return;
		const b = req.body || {};
		const alvo = await lerAlvo(req, b);
		const finalidade = String(b.finalidade ?? '0') === '1' ? '1' : '0';
		const { id, idOriginal } = await execucao.iniciar(req, { ...alvo, finalidade, opcoes: lerOpcoes(b.opcoes) });
		await auditoria.registrar(req, {
			...LOG, registroId: id, acao: 'I',
			descricao: `SPED Fiscal ${doisDig(alvo.mes)}/${alvo.ano} da empresa ${alvo.filial} (${FINALIDADES[finalidade]}) gerado`,
			depois: { empresa: alvo.filial, periodo: `${doisDig(alvo.mes)}/${alvo.ano}`, finalidade: FINALIDADES[finalidade], situacao: 'Processando' },
		});
		res.status(202).json({ id, id_original: idOriginal, message: 'Geração iniciada. Você recebe um aviso no sino quando o arquivo estiver pronto.' });
	} catch (erro) {
		responderErro(res, erro, 'iniciar a geração do SPED Fiscal');
	}
};

function resumoGeracao(g) {
	return {
		id: g.ID, filial: g.FILIAL, ano: g.ANO, mes: g.MES, finalidade: String(g.FINALIDADE), finalidade_nome: FINALIDADES[g.FINALIDADE] || '',
		perfil: g.PERFIL, versao_leiaute: g.COD_VER, usuario: g.LIG_ID_USUARIO, data_inicio: g.DATA_INICIO, data_fim: g.DATA_FIM,
		data_transmissao: g.DATA_TRANSMISSAO, recibo: g.RECIBO, situacao: g.SITUACAO, situacao_nome: g.SITUACAO_DESCRICAO,
		nome_arquivo: g.NOME_ARQUIVO, tamanho: g.TAMANHO_ARQUIVO, sha256: g.SHA256, linhas: g.QTD_LINHAS, id_original: g.ID_GERACAO_ORIGINAL,
		periodo: `${doisDig(g.MES)}/${g.ANO}`,
		...(g.EMPRESA !== undefined ? { empresa: g.EMPRESA ? `${g.FILIAL} - ${g.EMPRESA}` : String(g.FILIAL) } : {}),
		...(g.USUARIO !== undefined ? { usuario_nome: g.USUARIO || '' } : {}),
		...Object.fromEntries(Object.entries(g).filter(([k]) => k.startsWith('col_'))),
	};
}

/**
 * GET /contabil_sped_fiscal — histórico das gerações das empresas liberadas, no padrão das listagens: texto, filial,
 * ano, mes, periodo_inicio/periodo_fim (AAAA-MM), situacao (P, C, E, T; várias por vírgula), finalidade, avancado,
 * colunas, somente_total, ordem, offset e limit (padrão 50; -1 = todas, para a exportação).
 */
module.exports.index = async function (req, res) {
	try {
		if (await barrarSemPermissao(req, res)) return;
		const r = await geracao.listarTela(req, req.query);
		if (String(req.query.somente_total) === '1') return res.json({ total: r.total });
		res.json({ total: r.total, data: r.linhas.map(resumoGeracao) });
	} catch (erro) {
		responderErro(res, erro, 'listar as gerações do SPED Fiscal');
	}
};

/** GET /contabil_sped_fiscal/filtros — catálogo do filtro avançado do histórico das gerações. */
module.exports.filtros = async function (req, res) {
	if (await barrarSemPermissao(req, res)) return;
	return filtrosSped.catalogo(req, res);
};

async function lerGeracao(req, res) {
	const g = await geracao.ler(req.params.id);
	if (!g || !await filiais.liberada(req, g.FILIAL)) { res.status(404).json({ message: 'Geração não encontrada.' }); return null; }
	return g;
}

/** GET /contabil_sped_fiscal/:id — uma geração, com os totais por registro, a apuração, os avisos e os bloqueios (se falhou). */
module.exports.show = async function (req, res) {
	try {
		if (await barrarSemPermissao(req, res)) return;
		const g = await lerGeracao(req, res);
		if (!g) return;
		let erro = null;
		if (g.SITUACAO === 'E') { try { erro = JSON.parse(g.MENSAGEM_ERRO); } catch (e) { erro = { mensagem: g.MENSAGEM_ERRO }; } }
		res.json({ ...resumoGeracao(g), recibo_arquivo: g.SITUACAO === 'T' ? await recibos.resumo('SPED_FISCAL', g.ID) : null, opcoes: g.OPCOES, totais: g.TOTAIS && g.TOTAIS.registros, apuracao: g.TOTAIS && g.TOTAIS.apuracao,
			avisos: (g.TOTAIS && g.TOTAIS.avisos) || [], resumo: g.TOTAIS && g.TOTAIS.resumo, erro, mensagem: g.SITUACAO === 'E' ? null : g.MENSAGEM_ERRO });
	} catch (erro) {
		responderErro(res, erro, 'abrir a geração do SPED Fiscal');
	}
};

/** GET /contabil_sped_fiscal/:id/arquivo — download do TXT (Latin-1). */
module.exports.arquivo = async function (req, res) {
	try {
		if (await barrarSemPermissao(req, res)) return;
		const g = await lerGeracao(req, res);
		if (!g) return;
		const a = execucao.lerArquivo(g);
		if (!a) return res.status(409).json({ message: g.SITUACAO === 'P' ? 'O arquivo ainda está sendo gerado.' : 'Esta geração não tem arquivo (terminou com erro).' });
		if (a.faltando) return res.status(410).json({ message: 'O arquivo desta geração não está mais no servidor. Gere de novo.' });
		res.setHeader('Content-Type', 'text/plain; charset=ISO-8859-1');
		res.setHeader('Content-Disposition', `attachment; filename="${a.nome}"`);
		res.setHeader('X-Sha256', g.SHA256 || '');
		res.send(a.conteudo);
	} catch (erro) {
		responderErro(res, erro, 'baixar o arquivo do SPED Fiscal');
	}
};

/** PUT /contabil_sped_fiscal/:id/transmitida { data, recibo } — marca o arquivo como transmitido (383.01 + 383.03). */
module.exports.transmitida = async function (req, res) {
	try {
		if (await barrarSemPermissao(req, res)) return;
		if (await barrarSemPermissao(req, res, PERMISSAO_TRANSMITIDA)) return;
		const g = await lerGeracao(req, res);
		if (!g) return;
		const b = req.body || {};
		const depois = await geracao.marcarTransmitida(g.ID, { data: texto(b.data), recibo: texto(b.recibo) });
		await auditoria.registrar(req, {
			...LOG, registroId: g.ID, acao: 'A',
			descricao: `SPED Fiscal ${doisDig(g.MES)}/${g.ANO} da empresa ${g.FILIAL} marcado como transmitido`,
			antes: { situacao: g.SITUACAO_DESCRICAO, data_transmissao: '', recibo: '' },
			depois: { situacao: depois.SITUACAO_DESCRICAO, data_transmissao: String(depois.DATA_TRANSMISSAO || ''), recibo: depois.RECIBO || '' },
		});
		res.json({ message: 'Arquivo marcado como transmitido.', geracao: resumoGeracao(depois) });
	} catch (erro) {
		responderErro(res, erro, 'marcar o SPED Fiscal como transmitido');
	}
};

/** Rotas do arquivo do recibo (services/contabil/sped_recibo.js): baixar com a 383.01; anexar e remover com a 383.03. */
const rotaRecibo = (contexto, gravacao, executar) => async function (req, res) {
	try {
		if (await barrarSemPermissao(req, res)) return;
		if (gravacao && await barrarSemPermissao(req, res, { ...PERMISSAO_TRANSMITIDA, acao: contexto })) return;
		const g = await lerGeracao(req, res);
		if (!g) return;
		await executar(req, res, { tipo: 'SPED_FISCAL', geracao: g.ID, transmitida: g.SITUACAO === 'T', descricao: `SPED Fiscal ${doisDig(g.MES)}/${g.ANO} da empresa ${g.FILIAL}` });
	} catch (erro) {
		responderErro(res, erro, contexto);
	}
};
module.exports.recibo = rotaRecibo('baixar o recibo do SPED Fiscal', false, async (req, res, alvo) => recibos.enviar(res, await recibos.abrir(alvo.tipo, alvo.geracao)));
module.exports.gravarRecibo = rotaRecibo('anexar o recibo do SPED Fiscal', true, async (req, res, alvo) => res.json({ message: 'Recibo anexado.', recibo_arquivo: await recibos.gravar(req, alvo, req.body) }));
module.exports.removerRecibo = rotaRecibo('remover o recibo do SPED Fiscal', true, async (req, res, alvo) => { await recibos.remover(req, alvo); res.json({ message: 'Recibo removido.' }); });

module.exports.lerOpcoes = lerOpcoes;
