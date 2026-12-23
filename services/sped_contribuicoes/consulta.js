const b = require('../fiscal/dfe/banco');
const bancoEmpresa = require('../../utils/banco_empresa');
const filiais = require('../../utils/filiais_usuario');
const { compilar, sqlComValores, ErroFiltro } = require('../../utils/filtro_avancado');
const { pendentesEspelho } = require('../sped_fiscal/validacao');
const { periodo } = require('../sped_fiscal/motor');
const cadastro = require('./cadastro');
const informados = require('./informados');
const geracao = require('./geracao');
const leiaute = require('./leiaute');
const { raizCnpj } = require('./leitura');
const { n, r2, texto } = require('./regras');
const T = require('./tabelas');

/*
 * SPED PIS/COFINS: leitura para a tela (docs/sped_contribuicoes/04_tela.md): opções, histórico das gerações, lançamentos e
 * cadastros. Tudo é da pessoa jurídica (raiz do CNPJ): só aparece para quem tem todas as empresas dela liberadas. A gravação
 * está em cadastro.js e geracao.js.
 */

const { ErroSpedContrib, TIPOS } = cadastro;
const PRI = () => bancoEmpresa.banco('principal');
const filtrosGeracao = () => require('../../controllers/contabil/sped_contribuicoes_filtros');
const filtrosLancamento = () => require('../../controllers/contabil/sped_contribuicoes_lancamentos_filtros');
const curinga = (t) => `%${t.replace(/[\\%_]/g, (c) => `\\${c}`)}%`;
const lista = (mapa) => Object.entries(mapa).map(([valor, nome]) => ({ valor, texto: nome }));
const comCodigo = (mapa) => Object.keys(mapa).sort().map((valor) => ({ valor, texto: `${valor} - ${mapa[valor]}` }));
const mes7 = (d) => (d ? String(d).slice(0, 7) : null);
const mesValido = (v) => /^\d{4}-(0[1-9]|1[0-2])$/.test(texto(v));
const LUCROS = { P: 'Lucro presumido', R: 'Lucro real' };

/**
 * Pessoas jurídicas com alguma empresa liberada, a matriz primeiro: { raiz, filial, nome, cnpj, lucro, empresas, completa }.
 * `completa` = o usuário tem todas as empresas dela.
 */
async function pessoasJuridicas(req) {
	const linhas = await b.consultar(`SELECT e.FILIAL filial, ${filtrosGeracao().SQL.EMPRESA} nome, e.CNPJ cnpj, e.LUCRO lucro, e.REGIME_TRIBUT regime FROM ${PRI()}.empresas e WHERE e.FILIAL > 0 ORDER BY e.FILIAL`);
	const liberadas = await filiais.permitidas(req);
	const ordem = (l) => texto(l.cnpj).replace(/\W/g, '').slice(8, 12);
	const grupos = new Map();
	for (const l of linhas) {
		const algarismos = texto(l.cnpj).replace(/\W/g, '');
		if (!algarismos || /^0+$/.test(algarismos)) continue; // sem CNPJ não há arquivo
		const raiz = raizCnpj(l.cnpj);
		if (!grupos.has(raiz)) grupos.set(raiz, []);
		grupos.get(raiz).push(l);
	}
	const tem = (l) => liberadas === null || liberadas.includes(n(l.filial));
	return [...grupos].filter(([, g]) => g.some(tem)).map(([raiz, g]) => {
		g.sort((x, y) => ordem(x).localeCompare(ordem(y)) || n(x.filial) - n(y.filial));
		const m = g[0];
		return { raiz, filial: n(m.filial), nome: texto(m.nome), cnpj: texto(m.cnpj), lucro: texto(m.lucro).toUpperCase(), lucro_nome: LUCROS[texto(m.lucro).toUpperCase()] || 'Sem o tipo de lucro no cadastro',
			empresas: g.filter(tem).map((l) => ({ valor: n(l.filial), texto: `${l.filial} - ${texto(l.nome)}` })), total_empresas: g.length, completa: g.every(tem) };
	});
}

async function raizesCompletas(req) {
	return (await pessoasJuridicas(req)).filter((p) => p.completa).map((p) => p.raiz);
}

function comAvancado(avancado, filtros, permitido, where) {
	if (!avancado) return;
	try {
		const c = compilar(avancado, filtros.campos(), { permitido });
		if (c.sql) where.push(`(${sqlComValores(c, (v) => b.escape(v))})`);
	} catch (erro) {
		if (erro instanceof ErroFiltro) throw new ErroSpedContrib('invalido', erro.message);
		throw erro;
	}
}

function ordenacao(pedida, colunas, padrao) {
	try {
		const [o] = JSON.parse(pedida || '[]');
		if (o && Object.prototype.hasOwnProperty.call(colunas, o.campo)) {
			const direcao = String(o.ordem).toLowerCase() === 'desc' ? 'DESC' : 'ASC';
			return `${colunas[o.campo].map((c) => `${c} ${direcao}`).join(', ')}, ${padrao}`;
		}
	} catch (e) { /* ordem inválida: usa a padrão */ }
	return padrao;
}

/** Página pedida: padrão 50, até 1000; -1 = todas (exportação). */
const pagina = (q) => { const l = q.limit === undefined ? 50 : parseInt(q.limit, 10); return l > 0 ? ` LIMIT ${Math.min(l, 1000)} OFFSET ${Math.max(parseInt(q.offset, 10) || 0, 0)}` : ''; };

/* ------------------------------------------------------------------ gerações */

const dataHora = (c) => `DATE_FORMAT(${c}, '%Y-%m-%d %H:%i')`;
const SELECT_GERACAO = () => `g.ID id, g.RAIZ_CNPJ raiz, g.FILIAL filial, ${filtrosGeracao().SQL.EMPRESA} empresa, g.ANO ano, g.MES mes, g.FINALIDADE finalidade, g.RECIBO_ANTERIOR recibo_anterior, g.REGIME regime, g.COD_VER versao_leiaute,
	${filtrosGeracao().SQL.USUARIO()} usuario_nome, ${dataHora('g.DATA_INICIO')} data_inicio, ${dataHora('g.DATA_FIM')} data_fim, g.SITUACAO situacao, DATE_FORMAT(g.DATA_TRANSMISSAO, '%Y-%m-%d') data_transmissao, g.RECIBO recibo,
	g.NOME_ARQUIVO nome_arquivo, g.TAMANHO_ARQUIVO tamanho, g.SHA256 sha256, g.QTD_LINHAS linhas, g.VALOR_PIS pis, g.VALOR_COFINS cofins`;
const FROM_GERACAO = () => `${PRI()}.sped_contrib_geracao g LEFT JOIN ${PRI()}.empresas e ON e.FILIAL = g.FILIAL`;
const ORDEM_GERACAO = {
	periodo: ['g.ANO', 'g.MES'], empresa: ['g.FILIAL'], finalidade: ['g.FINALIDADE'], situacao: ['g.SITUACAO'], pis: ['g.VALOR_PIS'], cofins: ['g.VALOR_COFINS'], data_inicio: ['g.DATA_INICIO'], data_transmissao: ['g.DATA_TRANSMISSAO'],
	usuario: ['usuario_nome'], regime: ['g.REGIME'], recibo: ['g.RECIBO'], versao_leiaute: ['g.COD_VER'], linhas: ['g.QTD_LINHAS'], tamanho: ['g.TAMANHO_ARQUIVO'], nome_arquivo: ['g.NOME_ARQUIVO'], data_fim: ['g.DATA_FIM'], codigo: ['g.ID'],
};
const formatarGeracao = (l) => ({
	...l, periodo: geracao.mesAno(l.ano, l.mes), empresa: `${l.filial} - ${texto(l.empresa)}`, finalidade_nome: geracao.FINALIDADES[l.finalidade], situacao_nome: geracao.SITUACOES[l.situacao], regime_nome: geracao.REGIMES[l.regime] || '',
	usuario_nome: texto(l.usuario_nome), pis: l.pis === null ? null : r2(l.pis), cofins: l.cofins === null ? null : r2(l.cofins),
});

/** Histórico: texto, filial (qualquer uma da pessoa jurídica), periodo_inicio/periodo_fim (AAAA-MM), situacao (várias por vírgula), finalidade, avancado. */
async function listarGeracoes(req, q = {}) {
	const pessoas = (await pessoasJuridicas(req)).filter((p) => p.completa);
	const escolhidas = n(q.filial) > 0 ? pessoas.filter((p) => p.empresas.some((e) => e.valor === n(q.filial))) : pessoas;
	if (!escolhidas.length) return { total: 0, data: [] };
	const where = ['g.RAIZ_CNPJ IN (:raizes)'];
	const repl = { raizes: escolhidas.map((p) => p.raiz) };
	const mes = (v) => n(v.slice(0, 4)) * 12 + n(v.slice(5, 7));
	if (mesValido(q.periodo_inicio)) { where.push('g.ANO * 12 + g.MES >= :de'); repl.de = mes(q.periodo_inicio); }
	if (mesValido(q.periodo_fim)) { where.push('g.ANO * 12 + g.MES <= :ate'); repl.ate = mes(q.periodo_fim); }
	const situacoes = texto(q.situacao).toUpperCase().split(',').filter((s) => geracao.SITUACOES[s]);
	if (situacoes.length) { where.push('g.SITUACAO IN (:situacoes)'); repl.situacoes = situacoes; }
	if (geracao.FINALIDADES[texto(q.finalidade)]) { where.push('g.FINALIDADE = :finalidade'); repl.finalidade = texto(q.finalidade); }
	const filtros = filtrosGeracao();
	if (texto(q.texto)) {
		where.push(`(g.NOME_ARQUIVO LIKE :busca OR g.RECIBO LIKE :busca OR ${filtros.SQL.EMPRESA} LIKE :busca OR ${filtros.SQL.USUARIO()} LIKE :busca OR ${filtros.SQL.PERIODO} LIKE :busca)`);
		repl.busca = curinga(texto(q.texto));
	}
	comAvancado(q.avancado, filtros, await filtros.permitido(req), where);
	const onde = `FROM ${FROM_GERACAO()} WHERE ${where.join(' AND ')}`;
	const [t] = await b.consultar(`SELECT COUNT(*) total ${onde}`, repl);
	if (String(q.somente_total) === '1') return { total: n(t.total) };
	const linhas = await b.consultar(`SELECT ${SELECT_GERACAO()} ${onde} ORDER BY ${ordenacao(q.ordem, ORDEM_GERACAO, 'g.ID DESC')}${pagina(q)}`, repl);
	return { total: n(t.total), data: linhas.map(formatarGeracao) };
}

/** Geração completa (geracao.ler), se a pessoa jurídica estiver liberada. */
async function geracaoLiberada(req, id) {
	const g = await geracao.ler(id);
	if (!g || !(await raizesCompletas(req)).includes(g.RAIZ_CNPJ)) throw new ErroSpedContrib('nao_encontrado', 'Geração não encontrada.');
	return g;
}

/** Detalhe para a prévia: a apuração, os avisos e o motivo do erro. */
async function lerGeracao(req, id) {
	const g = await geracaoLiberada(req, id);
	const [l] = await b.consultar(`SELECT ${SELECT_GERACAO()} FROM ${FROM_GERACAO()} WHERE g.ID = :id`, { id: g.ID });
	let erro = null;
	if (g.SITUACAO === 'ERRO') { try { erro = JSON.parse(g.MENSAGEM_ERRO); } catch (e) { erro = { mensagem: 'Erro na geração.' }; } }
	const totais = g.TOTAIS || {};
	return { ...formatarGeracao(l), opcoes: g.OPCOES, resumo: totais.resumo || null, registros: totais.registros || null, avisos: totais.avisos || (erro && erro.avisos) || [], regerar: mes7(totais.regerar), erro };
}

/* ------------------------------------------------------------------ opções da tela */

/** Os 24 meses até o escolhido, com a situação do arquivo que vale em cada um (o transmitido antes dos demais). */
async function periodos(raiz, ano, mes) {
	const fim = ano * 12 + mes - 1;
	const linhas = await b.consultar(`SELECT ID id, ANO ano, MES mes, SITUACAO situacao FROM ${PRI()}.sped_contrib_geracao WHERE RAIZ_CNPJ = :raiz AND ANO * 12 + MES - 1 BETWEEN :inicio AND :fim ORDER BY ID DESC`, { raiz, inicio: fim - 23, fim });
	return Array.from({ length: 24 }, (_, i) => {
		const k = fim - i;
		const [a, m] = [Math.floor(k / 12), (k % 12) + 1];
		const doMes = linhas.filter((l) => n(l.ano) === a && n(l.mes) === m);
		const vale = doMes.find((l) => l.situacao === 'TRANSMITIDA') || doMes.find((l) => l.situacao === 'CONCLUIDA') || doMes[0] || null;
		return { ano: a, mes: m, texto: geracao.mesAno(a, m), geracoes: doMes.length, situacao: vale && vale.situacao, situacao_nome: vale ? geracao.SITUACOES[vale.situacao] : 'Não gerado', id: vale && vale.id };
	});
}

/** Notas e CT-e do faturamento que ainda não estão no espelho, por empresa. */
async function situacaoEspelho(filiaisDaRaiz, dtIni, dtFin) {
	const pendentes = [];
	let notas = 0;
	for (const filial of filiaisDaRaiz) {
		const p = await pendentesEspelho(filial, dtIni, dtFin);
		notas += p.noEspelho;
		if (p.notas || p.ctes) pendentes.push({ filial, notas: p.notas, ctes: p.ctes });
	}
	return { notas, pendentes, sincronizado: !pendentes.length };
}

/** Empresas, mês sugerido (o anterior) e, com a empresa, o que a janela de geração precisa. */
async function opcoes(req, q = {}) {
	const pessoas = await pessoasJuridicas(req);
	const hoje = new Date(new Date().toLocaleString('en-US', { timeZone: 'America/Sao_Paulo' }));
	const anterior = new Date(hoje.getFullYear(), hoje.getMonth() - 1, 1);
	const ano = n(q.ano) >= 2000 && n(q.ano) < 2100 ? n(q.ano) : anterior.getFullYear();
	const mes = n(q.mes) >= 1 && n(q.mes) <= 12 ? n(q.mes) : anterior.getMonth() + 1;
	const escolhida = n(q.filial) > 0 ? pessoas.find((p) => p.empresas.some((e) => e.valor === n(q.filial))) : pessoas.find((p) => p.completa);
	const saida = { pessoas, ano, mes, filial: escolhida ? escolhida.filial : null };
	if (!escolhida || !escolhida.completa) return saida;
	const { raiz, matriz, filiais: todas } = await cadastro.raizLiberada(req, escolhida.empresas[0].valor);
	const { dtIni, dtFin } = periodo(ano, mes);
	try { saida.versao_leiaute = leiaute.versaoPorData(dtFin, await leiaute.versoes()); } catch (e) { if (e.tipo !== 'leiaute') throw e; saida.aviso_leiaute = e.message; }
	const [e] = await b.consultar(`SELECT NOME_CON nome, CPF_CON cpf, CRC_CON crc, CNPJ_CON cnpj, CEP_CON cep, END_CON endereco, NUM_CON numero, COM_CON complemento, BAI_CON bairro, TEL_CON fone, FAX_CON fax, EMA_CON email, COD_CIDCON_IBGE codMun
		FROM ${PRI()}.empresas WHERE FILIAL = :matriz`, { matriz });
	const [ultima, doMes, contas, creditos, janela, espelho] = await Promise.all([
		geracao.ultima(raiz), geracao.doMes(raiz, ano, mes), informados.lerContas(raiz), informados.lerCreditos(raiz, dtIni), periodos(raiz, ano, mes), situacaoEspelho(todas, dtIni, dtFin),
	]);
	const anteriores = (ultima && ultima.OPCOES) || {};
	const transmitida = doMes.find((g) => g.SITUACAO === 'TRANSMITIDA');
	return {
		...saida, periodos: janela, espelho, transmitida: !!transmitida, recibo_transmitido: transmitida ? transmitida.RECIBO : null, contador: Object.fromEntries(Object.entries(e).map(([k, v]) => [k, texto(v)])),
		contas_informadas: !!(contas.receita || contas.credito || Object.keys(contas.cfop).length), saldo_anterior: { mes: mes7(creditos.arquivo), pis: r2(creditos.linhas.filter((l) => l.tributo === 'PIS').reduce((s, l) => s + l.saldo, 0)), cofins: r2(creditos.linhas.filter((l) => l.tributo === 'COFINS').reduce((s, l) => s + l.saldo, 0)) },
		// as escolhas do mês (natureza e frete) só valem para o próprio mês; as demais seguem o último arquivo
		sugestao: { regime: null, apropriacao: '2', dispensaEcd: false, atividade: null, ...escolhasGerais(anteriores), naturezas: {}, fretes: {}, ...escolhasDoMes(doMes) },
	};
}

const NOMES_REGIME = { 1: 'NAO_CUMULATIVO', 2: 'CUMULATIVO', 3: 'AMBOS' };
const escolhasGerais = (o) => Object.fromEntries(Object.entries({ regime: NOMES_REGIME[o.regime], apropriacao: o.apropriacao, dispensaEcd: o.dispensaEcd, atividade: o.atividade, contador: o.contador }).filter(([, v]) => v !== undefined));
function escolhasDoMes(doMes) {
	const g = doMes.find((x) => Object.keys(x.OPCOES.naturezas || {}).length || Object.keys(x.OPCOES.fretes || {}).length);
	return g ? { naturezas: g.OPCOES.naturezas || {}, fretes: g.OPCOES.fretes || {} } : {};
}

/** Listas fixas dos formulários. */
function tabelas() {
	const legiveis = (nomes) => lista(nomes);
	return {
		tipos: lista(TIPOS), regimes: lista(geracao.REGIMES), finalidades: lista(geracao.FINALIDADES), atividades: comCodigo(T.ATIVIDADES), naturezas_credito: comCodigo(T.NATUREZAS_CREDITO), naturezas_frete: comCodigo(T.NATUREZAS_FRETE),
		ajustes: comCodigo(T.AJUSTES), contribuicoes: Object.keys(T.CONTRIBUICOES).sort().map((c) => ({ valor: c, texto: `${c} - ${T.NOMES_CONTRIBUICAO[c]}` })),
		codigos_credito: ['1', '2', '3'].flatMap((g) => Object.keys(T.ORIGENS_CREDITO).sort().map((o) => ({ valor: g + o, texto: `${g}${o} - ${T.nomeCredito(g + o)}` }))).filter((c) => !['209', '309'].includes(c.valor)),
		ressarciveis: [...T.RESSARCIVEIS], compensaveis: [...T.COMPENSAVEIS],
		bens: legiveis({ EDIFICACAO_PROPRIA: 'Edificação própria', EDIFICACAO_DE_TERCEIROS: 'Edificação de terceiros', INSTALACAO: 'Instalação', MAQUINA: 'Máquina', EQUIPAMENTO: 'Equipamento', VEICULO: 'Veículo', OUTRO: 'Outro' }),
		utilizacoes: legiveis({ PRODUCAO: 'Produção de bens', PRESTACAO_DE_SERVICO: 'Prestação de serviços', LOCACAO: 'Locação', OUTRA: 'Outra' }),
		retencoes: legiveis({ ORGAO_FEDERAL: 'Órgão, autarquia ou fundação federal', ADMINISTRACAO_PUBLICA_FEDERAL: 'Outra entidade da administração federal', EMPRESA_PRIVADA: 'Empresa privada', FABRICANTE_DE_VEICULOS: 'Fabricante de máquinas e veículos', OUTRA: 'Outra' }),
		deducoes: legiveis({ MEDICAMENTOS: 'Crédito presumido de medicamentos', BEBIDAS_FRIAS: 'Bebidas frias', SUBSTITUTO_ZFM: 'Substituição tributária, Zona Franca de Manaus', SUBSTITUICAO_SEM_FATO_GERADOR: 'Substituição tributária sem a venda', OUTRA: 'Outra' }),
		formas_uso: legiveis({ RESSARCIMENTO: 'Pedido de ressarcimento', COMPENSACAO: 'Declaração de compensação', OUTRA_FORMA: 'Outra forma' }), sinais: legiveis({ ACRESCIMO: 'Acréscimo', REDUCAO: 'Redução' }),
	};
}

/* ------------------------------------------------------------------ lançamentos */

const MES = (c) => `DATE_FORMAT(l.${c}, '%Y-%m')`;
const CAMPOS_LANCAMENTO = {
	codigo: 'l.ID', filial: 'l.FILIAL', tipo: 'l.TIPO', competencia: MES('COMPETENCIA'), competencia_fim: MES('COMPETENCIA_FIM'), data_operacao: "DATE_FORMAT(l.DATA_OPERACAO, '%Y-%m-%d')", participante_tipo: 'l.PARTICIPANTE_TIPO', participante: 'l.PARTICIPANTE',
	cnpj: 'l.CNPJ', descricao: 'l.DESCRICAO', documento: 'l.DOCUMENTO', valor: 'l.VALOR', valor_excluido: 'l.VALOR_EXCLUIDO', cst: 'l.CST', base_pis: 'l.BASE_PIS', aliquota_pis: 'l.ALIQUOTA_PIS', valor_pis: 'l.VALOR_PIS', base_cofins: 'l.BASE_COFINS',
	aliquota_cofins: 'l.ALIQUOTA_COFINS', valor_cofins: 'l.VALOR_COFINS', natureza_credito: 'l.NATUREZA_CREDITO', natureza_receita: 'l.NATUREZA_RECEITA', receita_bruta: 'l.RECEITA_BRUTA', cumulativo: 'l.CUMULATIVO', importado: 'l.IMPORTADO', bem: 'l.BEM',
	utilizacao: 'l.UTILIZACAO', mes_aquisicao: MES('MES_AQUISICAO'), parcelas: 'l.PARCELAS', natureza_retencao: 'l.NATUREZA_RETENCAO', codigo_receita: 'l.CODIGO_RECEITA', origem_deducao: 'l.ORIGEM_DEDUCAO', sinal: 'l.SINAL', codigo_ajuste: 'l.CODIGO_AJUSTE',
	codigo_apuracao: 'l.CODIGO_APURACAO', competencia_credito: MES('COMPETENCIA_CREDITO'), forma_uso: 'l.FORMA_USO', conta: 'l.CONTA',
};
const NUMEROS = ['valor', 'valor_excluido', 'base_pis', 'aliquota_pis', 'valor_pis', 'base_cofins', 'aliquota_cofins', 'valor_cofins'];
const ORDEM_LANCAMENTO = {
	descricao: ['l.DESCRICAO'], competencia: ['l.COMPETENCIA'], competencia_fim: ['l.COMPETENCIA_FIM'], empresa: ['l.FILIAL'], tipo: ['l.TIPO'], valor: ['l.VALOR'], pis: ['l.VALOR_PIS'], cofins: ['l.VALOR_COFINS'], participante: ['participante_nome'],
	documento: ['l.DOCUMENTO'], cst: ['l.CST'], natureza_credito: ['l.NATUREZA_CREDITO'], conta: ['conta_nome'], codigo: ['l.ID'],
};
const selectLancamento = () => `${Object.entries(CAMPOS_LANCAMENTO).map(([k, v]) => `${v} ${k}`).join(', ')}, ${filtrosLancamento().SQL.EMPRESA} empresa, ${filtrosLancamento().SQL.PARTICIPANTE} participante_nome,
	NULLIF(TRIM(CONCAT(COALESCE(p.COD_CONTABIL, ''), ' ', COALESCE(p.NOME, ''))), '') conta_nome, ${dataHora('COALESCE(l.DATA_ALTERACAO, l.DATA_INCLUSAO)')} gravado_em, COALESCE(NULLIF(TRIM(u.APELIDO), ''), TRIM(u.NOME)) gravado_por`;
const formatarLancamento = (l) => ({
	...l, ...Object.fromEntries(NUMEROS.map((c) => [c, n(l[c])])), empresa: `${l.filial} - ${texto(l.empresa)}`, tipo_nome: TIPOS[l.tipo], natureza_credito_nome: l.natureza_credito ? `${l.natureza_credito} - ${T.NATUREZAS_CREDITO[l.natureza_credito] || ''}` : '',
});

/** Lançamentos: texto, filial, tipo, mes_inicial/mes_final (AAAA-MM; vale o que se repete no intervalo), avancado. */
async function listarLancamentos(req, q = {}) {
	const vazio = { total: 0, totais: { pis: 0, cofins: 0 }, data: [] };
	const raizes = await raizesCompletas(req);
	if (!raizes.length) return vazio;
	const where = ['l.RAIZ_CNPJ IN (:raizes)'];
	const repl = { raizes };
	if (n(q.filial) > 0) { where.push('l.FILIAL = :filial'); repl.filial = n(q.filial); }
	if (TIPOS[texto(q.tipo)]) { where.push('l.TIPO = :tipo'); repl.tipo = texto(q.tipo); }
	if (mesValido(q.mes_inicial)) { where.push('IFNULL(l.COMPETENCIA_FIM, l.COMPETENCIA) >= :de'); repl.de = `${q.mes_inicial}-01`; }
	if (mesValido(q.mes_final)) { where.push('l.COMPETENCIA <= :ate'); repl.ate = `${q.mes_final}-01`; }
	const filtros = filtrosLancamento();
	if (texto(q.texto)) { where.push(`(l.DESCRICAO LIKE :busca OR l.DOCUMENTO LIKE :busca OR l.CNPJ LIKE :busca OR ${filtros.SQL.PARTICIPANTE} LIKE :busca)`); repl.busca = curinga(texto(q.texto)); }
	comAvancado(q.avancado, filtros, await filtros.permitido(req), where);
	const onde = `FROM ${PRI()}.sped_contrib_lancamento l ${filtros.SQL.JUNCOES()} WHERE ${where.join(' AND ')}`;
	const [t] = await b.consultar(`SELECT COUNT(*) total, COALESCE(SUM(l.VALOR_PIS), 0) pis, COALESCE(SUM(l.VALOR_COFINS), 0) cofins ${onde}`, repl);
	if (String(q.somente_total) === '1') return { total: n(t.total) };
	const linhas = await b.consultar(`SELECT ${selectLancamento()} ${onde} ORDER BY ${ordenacao(q.ordem, ORDEM_LANCAMENTO, 'l.COMPETENCIA DESC, l.ID DESC')}${pagina(q)}`, repl);
	return { total: n(t.total), totais: { pis: r2(t.pis), cofins: r2(t.cofins) }, data: linhas.map(formatarLancamento) };
}

async function lerLancamento(req, id) {
	const raizes = await raizesCompletas(req);
	const [l] = n(id) > 0 && raizes.length ? await b.consultar(`SELECT ${selectLancamento()} FROM ${PRI()}.sped_contrib_lancamento l ${filtrosLancamento().SQL.JUNCOES()} WHERE l.ID = :id AND l.RAIZ_CNPJ IN (:raizes)`, { id: n(id), raizes }) : [];
	if (!l) throw new ErroSpedContrib('nao_encontrado', 'Lançamento não encontrado ou de empresa não liberada para você.');
	return formatarLancamento(l);
}

/* ------------------------------------------------------------------ contas, naturezas e saldo inicial */

/** Os três cadastros da pessoa jurídica, para uma tela só. */
async function lerCadastros(req, filial) {
	const { raiz, matriz } = await cadastro.raizLiberada(req, filial);
	const [contas, naturezas, saldos] = await Promise.all([
		b.consultar(`SELECT c.TIPO tipo, c.CFOP cfop, c.CONTA conta, TRIM(CONCAT(COALESCE(p.COD_CONTABIL, ''), ' ', COALESCE(p.NOME, 'conta não encontrada'))) conta_nome FROM ${PRI()}.sped_contrib_conta c
			LEFT JOIN ${PRI()}.plano_contabil p ON p.CODIGO = c.CONTA WHERE c.RAIZ_CNPJ = :raiz ORDER BY c.TIPO DESC, c.CFOP`, { raiz }),
		informados.lerNaturezas(raiz),
		b.consultar(`SELECT DATE_FORMAT(COMPETENCIA_ARQUIVO, '%Y-%m') mes, DATE_FORMAT(COMPETENCIA_ORIGEM, '%Y-%m') origem, TRIBUTO tributo, CODIGO_CREDITO codigo, VALOR_APURADO apurado, VALOR_DESCONTADO descontado, VALOR_RESSARCIDO ressarcido,
			VALOR_COMPENSADO compensado, VALOR_OUTROS_USOS outros, SALDO saldo, ORIGEM quem FROM ${PRI()}.sped_contrib_credito WHERE RAIZ_CNPJ = :raiz ORDER BY COMPETENCIA_ARQUIVO, COMPETENCIA_ORIGEM, CODIGO_CREDITO, TRIBUTO DESC`, { raiz }),
	]);
	const valores = (l) => ({ ...l, ...Object.fromEntries(['apurado', 'descontado', 'ressarcido', 'compensado', 'outros', 'saldo'].map((c) => [c, n(l[c])])) });
	const [iniciais, fechados] = [saldos.filter((s) => s.quem === 'SALDO_INICIAL').map(valores), saldos.filter((s) => s.quem === 'ARQUIVO').map(valores)];
	const ultimo = fechados.length ? fechados[fechados.length - 1].mes : null;
	return {
		filial: matriz, contas: contas.map((c) => ({ ...c, cfop: texto(c.cfop), conta: n(c.conta) })), naturezas: naturezas.map((x) => ({ cst: x.CST, ncm: texto(x.NCM), natureza: x.NATUREZA, descricao: texto(x.DESCRICAO) })),
		// a linha zerada só marca o mês como fechado sem saldo
		saldo: { mes: iniciais.length ? iniciais[0].mes : null, linhas: iniciais.filter((s) => s.saldo > 0), pode_mudar: !fechados.length },
		saldo_atual: ultimo ? { mes: ultimo, linhas: fechados.filter((s) => s.mes === ultimo && s.saldo > 0).map((s) => ({ ...s, codigo_nome: T.nomeCredito(s.codigo) })) } : null,
	};
}

module.exports = { comAvancado, ordenacao, pagina, curinga, pessoasJuridicas, opcoes, tabelas, listarGeracoes, geracaoLiberada, lerGeracao, listarLancamentos, lerLancamento, lerCadastros };
