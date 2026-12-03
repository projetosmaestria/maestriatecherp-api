const { QueryTypes } = require('sequelize');
const principal = require('../../databases/sq_principal');
const helper = require('../../utils/helper.util');
const { compilar, sqlComValores, ErroFiltro } = require('../../utils/filtro_avancado');
const colunasGrid = require('../../utils/colunas_grid');
const { rtfParaTexto, ehRtf } = require('../../utils/rtf_texto');
const filtros = require('../../controllers/imobiliaria/locacao_historico_filtros');

/*
 * Imobiliária > Histórico de locações (SAX desktop: IMOBILIARIA/forms_consulta/u_consultaAuditoriaLocacao.pas,
 * forms_cadastro/u_cadastroAuditoriaLocacao.pas e data_module/u_dm_auditoriaLocacao.pas, revisados no commit 40757b0d8
 * do develop; tabela principal.locacao_auditoria): regras, sem HTTP.
 *   - o histórico tem os registros automáticos (A: gerados pelo sistema — aprovação, desativação, reajuste, IRRF...) e
 *     as observações manuais (M) de cada contrato de locação;
 *   - só o manual é incluído, alterado e excluído; o automático só é consultado (decisão de 02/12/2026: no desktop a
 *     alteração transformava o automático em manual; a exclusão já era bloqueada);
 *   - inclusão: locação existente e de empresa liberada (qualquer situação, como o desktop) e o texto (até 5.000
 *     caracteres); usuário, data e hora do registro são os da gravação; a alteração não muda usuário nem data do
 *     registro, só a data da alteração;
 *   - o texto manual antigo do desktop está em RTF: a tela recebe e exporta o texto simples (utils/rtf_texto.js) e a
 *     alteração grava texto simples (o desktop abre texto simples normalmente);
 *   - exclusão de vários é tudo ou nada (409 com os automáticos selecionados);
 *   - registros de contratos excluídos ficam (são o histórico deles) e aparecem como "Contrato excluído".
 * A empresa do registro é a da locação (locacoes.LIG_ID_FILIAL): quem não vê todas as empresas não vê os registros de
 * empresas não liberadas nem os de contratos excluídos (sem empresa); a leitura deles responde "não encontrado".
 * `filtroFilial` é o trecho de filiais.condicao(req, 'L.LIG_ID_FILIAL').
 */

class ErroHistorico extends Error {
	/** tipo: 'invalido' | 'nao_encontrado' | 'em_uso' */
	constructor(tipo, mensagem, detalhes = {}) {
		super(mensagem);
		this.tipo = tipo;
		this.detalhes = detalhes;
	}
}

const SQL = filtros.SQL;
const dataSql = filtros.dataSql;
const publico = filtros.publico;
const MAX_TEXTO = 5000;

const codigoReal = (valor) => Number(helper.verificarDecodificarPk(valor)) || 0;
const codificar = (c) => helper.verificarCodificarPk(Number(c));
const consultar = (sql, replacements, transaction) => principal.query(sql, { replacements, type: QueryTypes.SELECT, transaction });
const executar = (sql, replacements, transaction) => principal.query(sql, { replacements, transaction });
const hoje = () => new Date().toLocaleDateString('sv-SE', { timeZone: 'America/Sao_Paulo' });
const agoraHora = () => new Date().toLocaleTimeString('pt-BR', { timeZone: 'America/Sao_Paulo', hour12: false });
const dataIso = (v) => {
	const t = String(v || '').slice(0, 10);
	if (!/^\d{4}-\d{2}-\d{2}$/.test(t) || Number.isNaN(Date.parse(t))) return '';
	const [a, m, d] = t.split('-').map(Number);
	const data = new Date(Date.UTC(a, m - 1, d));
	return data.getUTCMonth() === m - 1 && data.getUTCDate() === d && a >= 1900 && a <= 2200 ? t : '';
};
const br = (d) => (d ? String(d).slice(0, 10).split('-').reverse().join('/') : '');
const invalido = (problemas) => new ErroHistorico('invalido', problemas.join(' '), { erros: problemas });
/** Texto do histórico para a tela: o RTF do desktop vira texto simples (sem o NUL que o RichEdit deixa no fim). */
const textoDoHistorico = (m) => rtfParaTexto(m || '').replace(/\u0000/g, '').replace(/\r\n?/g, '\n').trim();

// ---------------------------------------------------------------- leitura

const CAMPOS_LEITURA = () => `A.ID_AUDITORIA codigo, A.LIG_ID_LOCACAO locacao, L.LIG_ID_FILIAL filial, ${SQL.empresa()} empresa_nome,
	L.LIG_ID_LOCATARIO locatario, TRIM(C.NOME) locatario_nome, TRIM(C.APELIDO) locatario_fantasia, ${SQL.locacaoSituacao()} locacao_situacao,
	${SQL.tipo()} tipo, A.MENSAGEM mensagem, A.LIG_ID_USUARIO usuario, TRIM(V.APELIDO) usuario_nome,
	${dataSql('A.DATA_REGISTRO')} data, TIME_FORMAT(A.HORA_REGISTRO, '%H:%i') hora, ${dataSql('A.DATA_ALTERACAO')} data_alteracao,
	${SQL.imoveis()} imoveis`;

function normalizar(l) {
	return {
		...l,
		codigo: codificar(l.codigo),
		numero: Number(l.codigo) || 0,
		locacao: Number(l.locacao) || 0,
		filial: Number(l.filial) || 0,
		empresa_nome: String(l.empresa_nome || '').trim(),
		locatario: Number(l.locatario) || 0,
		locatario_nome: l.locatario_nome || '',
		locatario_fantasia: l.locatario_fantasia || '',
		locacao_situacao: l.locacao_situacao || 'X',
		tipo: l.tipo === 'M' ? 'M' : 'A',
		tipo_nome: filtros.TIPOS[l.tipo === 'M' ? 'M' : 'A'],
		mensagem: textoDoHistorico(l.mensagem),
		formatado: ehRtf(l.mensagem),
		usuario: Number(l.usuario) || 0,
		usuario_nome: l.usuario_nome || '',
		hora: l.hora && l.hora !== '00:00' ? l.hora : '',
		imoveis: l.imoveis || '',
	};
}

/** Registro no formato da tela, ou null (inexistente ou de empresa não liberada). */
async function ler(codigo, filtroFilial = '', transaction) {
	const [l] = await consultar(`SELECT ${CAMPOS_LEITURA()} FROM ${filtros.FROM()} WHERE A.ID_AUDITORIA = :codigo ${filtroFilial}`, { codigo }, transaction);
	return l ? normalizar(l) : null;
}

async function lerOuFalhar(codigo, filtroFilial = '', transaction) {
	const r = await ler(codigo, filtroFilial, transaction);
	if (!r) throw new ErroHistorico('nao_encontrado', `Registro ${codigo} do histórico não encontrado.`);
	return r;
}

// ---------------------------------------------------------------- listagem

const ORDENACOES = {
	codigo: 'A.ID_AUDITORIA',
	data: 'A.DATA_REGISTRO',
	data_alteracao: 'A.DATA_ALTERACAO',
	locacao: 'A.LIG_ID_LOCACAO',
	locatario: 'locatario_nome',
	tipo: 'A.TIPO_REGISTRO',
	usuario: 'usuario_nome',
	filial: 'L.LIG_ID_FILIAL',
	locacao_situacao: 'locacao_situacao',
};

function ordenacao(ordemPedida, extras) {
	try {
		const pedida = JSON.parse(ordemPedida || '[]')[0];
		const direcao = pedida && String(pedida.ordem).toLowerCase() === 'asc' ? 'ASC' : 'DESC';
		// Na data, a hora e o número desempatam (vários registros no mesmo dia)
		if (pedida && pedida.campo === 'data') return `A.DATA_REGISTRO ${direcao}, A.HORA_REGISTRO ${direcao}, A.ID_AUDITORIA ${direcao}`;
		if (pedida && ORDENACOES[pedida.campo]) return `${ORDENACOES[pedida.campo]} ${direcao}, A.ID_AUDITORIA DESC`;
		if (pedida && extras.includes(pedida.campo)) return `\`col_${pedida.campo}\` ${direcao}, A.ID_AUDITORIA DESC`;
	} catch (e) { /* ordem inválida: usa a padrão */ }
	// Como o desktop: os registrados por último primeiro
	return 'A.ID_AUDITORIA DESC';
}

/**
 * Listagem: busca (nome/apelido do locatário, usuário, texto do histórico, imóvel da locação; número: locação ou
 * registro), filtros da barra (tipo, período do registro, empresa, locação, usuário), filtro avançado, colunas
 * escolhidas, ordem e página.
 */
async function listar(q, { permitido, filtroFilial = '' }) {
	const where = [`A.ID_AUDITORIA <> 0 ${filtroFilial}`];
	const repl = {};
	if (parseInt(q.filial, 10) > 0) { where.push('L.LIG_ID_FILIAL = :filial'); repl.filial = parseInt(q.filial, 10); }
	if (q.ids) {
		const ids = [...new Set(String(q.ids).split(',').map(codigoReal).filter((c) => c > 0))];
		where.push(ids.length ? `A.ID_AUDITORIA IN (${ids.join(',')})` : '1 = 0');
	}
	if (q.tipo === 'A' || q.tipo === 'M') { where.push(`${SQL.tipo()} = :tipo`); repl.tipo = q.tipo; }
	if (dataIso(q.inicio)) { where.push('A.DATA_REGISTRO >= :inicio'); repl.inicio = dataIso(q.inicio); }
	if (dataIso(q.fim)) { where.push('A.DATA_REGISTRO <= :fim'); repl.fim = dataIso(q.fim); }
	for (const [param, coluna] of [['locacao', 'A.LIG_ID_LOCACAO'], ['usuario', 'A.LIG_ID_USUARIO'], ['locatario', 'L.LIG_ID_LOCATARIO']]) {
		if (parseInt(q[param], 10) > 0) { where.push(`${coluna} = :${param}`); repl[param] = parseInt(q[param], 10); }
	}

	const texto = String(q.texto || '').trim();
	if (texto) {
		repl.texto = `%${texto.replace(/[\\%_]/g, (c) => `\\${c}`)}%`;
		const busca = ['C.NOME LIKE :texto', 'C.APELIDO LIKE :texto', 'V.APELIDO LIKE :texto', 'A.MENSAGEM LIKE :texto',
			`A.LIG_ID_LOCACAO IN (SELECT li.LIG_ID_LOCACAO FROM locacao_imoveis li JOIN boxes bo ON bo.ID_BOX = li.LIG_ID_IMOVEL WHERE bo.NUMERO LIKE :texto)`];
		if (/^\d+$/.test(texto)) {
			// Número: a locação ou o registro
			busca.push('A.LIG_ID_LOCACAO = :numeroBusca', 'A.ID_AUDITORIA = :codigoBusca');
			repl.numeroBusca = Number(texto);
			repl.codigoBusca = codigoReal(texto);
		}
		where.push(`(${busca.join(' OR ')})`);
	}
	if (q.avancado) {
		try {
			const compilado = compilar(q.avancado, filtros.campos(), { permitido });
			if (compilado.sql) where.push(`(${sqlComValores(compilado, (v) => principal.escape(v))})`);
		} catch (erro) {
			if (erro instanceof ErroFiltro) throw new ErroHistorico('invalido', erro.message, { erros: [erro.message] });
			throw erro;
		}
	}
	const condicao = where.join(' AND ');
	const [t] = await consultar(`SELECT COUNT(*) total, SUM(A.TIPO_REGISTRO = 'M') manuais FROM ${filtros.FROM()} WHERE ${condicao}`, repl);
	const totais = { total: Number(t.total) || 0, manuais: Number(t.manuais) || 0 };
	if (q.somente_total === '1') return totais;

	const catalogo = filtros.colunas();
	const extras = q.colunas ? colunasGrid.colunasValidas(catalogo, q.colunas, permitido).filter((c) => catalogo[c].sql) : [];
	const limite = q.limit === undefined ? 100 : parseInt(q.limit, 10);
	const pagina = limite > 0 ? `LIMIT ${limite} OFFSET ${Math.max(parseInt(q.offset, 10) || 0, 0)}` : '';
	const linhas = await consultar(`SELECT ${CAMPOS_LEITURA()} ${extras.map((c) => `, ${catalogo[c].sql} \`col_${c}\``).join('')}
		FROM ${filtros.FROM()} WHERE ${condicao} ORDER BY ${ordenacao(q.ordem, extras)} ${pagina}`, repl);
	return { ...totais, data: linhas.map(normalizar) };
}

// ---------------------------------------------------------------- locação (formulário)

/** Locação para o formulário: locatário, empresa, situação, vigência e imóveis. 404 fora das empresas liberadas. */
async function dadosLocacao(numeroLocacao, { filtroFilial = '' } = {}) {
	const numero = parseInt(numeroLocacao, 10) || 0;
	if (numero <= 0) throw invalido(['Informe o número da locação.']);
	const [l] = await consultar(`SELECT L.ID_LOCACAO numero, L.LIG_ID_FILIAL filial, ${SQL.empresa()} empresa_nome, L.LIG_ID_LOCATARIO locatario,
		TRIM(C.NOME) locatario_nome, TRIM(C.APELIDO) locatario_fantasia,
		IF(${filtros.dataValida('L.DATA_CANCELAMENTO')}, 'C', IF(L.ATIVO = 'True', 'A', 'I')) situacao,
		${dataSql('L.DATA_VIGENCIA_INICIAL')} vigencia_inicial, ${dataSql('L.DATA_VIGENCIA_FINAL')} vigencia_final,
		${dataSql('L.DATA_CANCELAMENTO')} cancelamento, L.TOTAL_LOCACAO total
		FROM locacoes L LEFT JOIN ${publico()}.cad_clie C ON C.CODIGO = L.LIG_ID_LOCATARIO
		WHERE L.ID_LOCACAO = :numero ${filtroFilial}`, { numero });
	if (!l) throw new ErroHistorico('nao_encontrado', `Locação ${numero} não encontrada nas empresas liberadas para você.`);
	const imoveis = await consultar(`SELECT li.LIG_ID_IMOVEL imovel, TRIM(bo.NUMERO) nome, IF(bo.ATIVO = 'True', 'S', 'N') ativo
		FROM locacao_imoveis li LEFT JOIN boxes bo ON bo.ID_BOX = li.LIG_ID_IMOVEL
		WHERE li.LIG_ID_LOCACAO = :numero ORDER BY bo.NUMERO, li.LIG_ID_IMOVEL`, { numero });
	return {
		numero: Number(l.numero),
		filial: Number(l.filial) || 0,
		empresa_nome: String(l.empresa_nome || '').trim(),
		locatario: Number(l.locatario) || 0,
		locatario_nome: l.locatario_nome || '',
		locatario_fantasia: l.locatario_fantasia || '',
		situacao: l.situacao,
		vigencia_inicial: l.vigencia_inicial,
		vigencia_final: l.vigencia_final,
		cancelamento: l.cancelamento,
		total: Number(l.total) || 0,
		imoveis: imoveis.map((i) => ({ imovel: Number(i.imovel), nome: i.nome || '', ativo: i.ativo === 'S' ? 'S' : 'N' })),
	};
}

// ---------------------------------------------------------------- gravação

/** Confere locação e texto; devolve { locacao, mensagem } ou lança 422. */
async function validar(dados, filtroFilial, transaction) {
	const problemas = [];
	const locacao = parseInt(dados && dados.locacao, 10) || 0;
	const mensagem = String((dados && dados.mensagem) || '').replace(/\r\n?/g, '\n').trim();
	if (locacao <= 0) problemas.push('Informe a locação.');
	if (!mensagem) problemas.push('Escreva o histórico.');
	else if (mensagem.length > MAX_TEXTO) problemas.push(`O histórico tem no máximo ${MAX_TEXTO.toLocaleString('pt-BR')} caracteres.`);
	if (locacao > 0) {
		const [l] = await consultar(`SELECT L.ID_LOCACAO FROM locacoes L WHERE L.ID_LOCACAO = :locacao ${filtroFilial}`, { locacao }, transaction);
		if (!l) problemas.push(`Locação ${locacao} não encontrada nas empresas liberadas para você.`);
	}
	if (problemas.length) throw invalido(problemas);
	return { locacao, mensagem };
}

/** Inclui uma observação manual. usuario: quem registra (req.userId). */
async function incluir(dados, { filtroFilial = '', usuario = 0 } = {}) {
	const v = await validar(dados, filtroFilial);
	const [id] = await executar(`INSERT INTO locacao_auditoria (LIG_ID_LOCACAO, LIG_ID_USUARIO, TIPO_REGISTRO, MENSAGEM, DATA_REGISTRO, HORA_REGISTRO, DATA_ALTERACAO)
		VALUES (:locacao, :usuario, 'M', :mensagem, :hoje, :hora, :hoje)`, { ...v, usuario: Number(usuario) || 0, hoje: hoje(), hora: agoraHora() });
	return lerOuFalhar(Number(id));
}

/** Motivo de não alterar/excluir: só o manual muda. */
const bloqueio = (r) => (r.tipo === 'A' ? 'registro automático (gerado pelo sistema): só pode ser consultado' : '');

/** Altera a observação manual (locação e texto). Devolve { antes, depois }. */
async function alterar(id, dados, { filtroFilial = '' } = {}) {
	const codigo = codigoReal(id);
	const antes = await lerOuFalhar(codigo, filtroFilial);
	if (antes.tipo === 'A') throw invalido([`O registro ${antes.codigo} é automático (gerado pelo sistema): não pode ser alterado.`]);
	const v = await validar(dados, filtroFilial);
	await executar(`UPDATE locacao_auditoria SET LIG_ID_LOCACAO = :locacao, MENSAGEM = :mensagem, DATA_ALTERACAO = :hoje
		WHERE ID_AUDITORIA = :codigo AND TIPO_REGISTRO = 'M'`, { ...v, codigo, hoje: hoje() });
	return { antes, depois: await lerOuFalhar(codigo) };
}

const descrever = (r) => `locação ${r.locacao}${r.locatario_nome ? ` - ${r.locatario_nome}` : ''}, ${br(r.data)}`;

/** Exclui um ou vários registros manuais (números separados por vírgula), tudo ou nada (409 com os automáticos). */
async function excluir(ids, { filtroFilial = '' } = {}) {
	const codigos = [...new Set(String(ids).split(',').map(codigoReal).filter((c) => c > 0))];
	if (!codigos.length) throw new ErroHistorico('invalido', 'Informe os registros a excluir.');
	const registros = (await Promise.all(codigos.map((c) => ler(c, filtroFilial)))).filter(Boolean);
	const encontrados = new Set(registros.map((r) => r.numero));
	const faltando = codigos.filter((c) => !encontrados.has(c));
	if (faltando.length) throw new ErroHistorico('nao_encontrado', `Registro(s) não encontrado(s): ${faltando.map(codificar).join(', ')}. Nada foi excluído.`);
	const bloqueados = registros.filter(bloqueio).map((r) => ({ codigo: r.codigo, nome: `Registro ${r.codigo} - ${descrever(r)}`, usos: [bloqueio(r)] }));
	if (bloqueados.length) {
		const lista = bloqueados.map((b) => b.nome).join('; ');
		throw new ErroHistorico('em_uso', `Nenhum registro foi excluído. Os registros automáticos não podem ser excluídos: ${lista}. Desmarque esses registros e exclua os demais.`, { bloqueados });
	}
	await executar("DELETE FROM locacao_auditoria WHERE ID_AUDITORIA IN (:codigos) AND TIPO_REGISTRO = 'M'", { codigos });
	return registros;
}

// ---------------------------------------------------------------- prévia e relatório

/** Resumo para a prévia: o registro, a locação (vigência, situação, imóveis) e a quantidade de registros dela. */
async function resumo(id, filtroFilial = '') {
	const codigo = codigoReal(id);
	const r = await lerOuFalhar(codigo, filtroFilial);
	const locacao = r.locacao_situacao === 'X' ? null : await dadosLocacao(r.locacao).catch(() => null);
	const [q] = await consultar(`SELECT COUNT(*) total, SUM(TIPO_REGISTRO = 'M') manuais, ${dataSql('MIN(DATA_REGISTRO)')} primeiro
		FROM locacao_auditoria WHERE LIG_ID_LOCACAO = :l`, { l: r.locacao });
	return {
		...r,
		locacao_dados: locacao,
		registros_locacao: { total: Number(q && q.total) || 0, manuais: Number(q && q.manuais) || 0, primeiro: (q && q.primeiro) || null },
	};
}

/**
 * Histórico de uma locação para o relatório (como relatorioHistoricoLocacoes.fr3 do desktop): a locação (locatário,
 * empresa, situação, imóveis) e os registros em ordem de data. Contrato excluído também sai (só os registros).
 */
async function historicoDaLocacao(numeroLocacao, { filtroFilial = '' } = {}) {
	const numero = parseInt(numeroLocacao, 10) || 0;
	if (numero <= 0) throw invalido(['Informe o número da locação.']);
	const linhas = await consultar(`SELECT ${CAMPOS_LEITURA()} FROM ${filtros.FROM()} WHERE A.LIG_ID_LOCACAO = :numero ${filtroFilial}
		ORDER BY A.DATA_REGISTRO, A.HORA_REGISTRO, A.ID_AUDITORIA`, { numero });
	const locacao = await dadosLocacao(numero, { filtroFilial }).catch((e) => {
		if (e instanceof ErroHistorico && e.tipo === 'nao_encontrado') return null;
		throw e;
	});
	if (!locacao && !linhas.length) throw new ErroHistorico('nao_encontrado', `Locação ${numero} não encontrada nas empresas liberadas para você.`);
	return { numero, locacao, registros: linhas.map(normalizar) };
}

module.exports = {
	ErroHistorico, listar, ler, lerOuFalhar, incluir, alterar, excluir, resumo, dadosLocacao, historicoDaLocacao, descrever,
	codigoReal, textoDoHistorico, br, MAX_TEXTO,
};
