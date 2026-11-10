const { QueryTypes } = require('sequelize');
const principal = require('../../databases/sq_principal');
const helper = require('../../utils/helper.util');
const { compilar, sqlComValores, ErroFiltro } = require('../../utils/filtro_avancado');
const colunasGrid = require('../../utils/colunas_grid');
const filtros = require('../../controllers/imobiliaria/tabela_reducao_filtros');

/*
 * Imobiliária > Cadastros > Tabela de isenção e redução do IR mensal (SAX desktop:
 * _Shared/forms_cadastro/u_cadastrotabelareducao.pas e forms_consulta/u_consultatabelareducao.pas): regras do
 * cadastro, sem HTTP. Tabelas principal.tabela_reducao (cabeçalho) e principal.tabela_reducao_faixas (faixas,
 * ligadas por TABELA, com chave estrangeira ON DELETE NO ACTION: as faixas são apagadas antes da tabela).
 *
 * O cálculo do IR 2026 do desktop (CalculoImposto2026 em IMOBILIARIA/data_module/u_dm_ordensRepasse.pas e
 * u_dm_ordens_locacoes.pas) escolhe a tabela pela data (vigência inicial <= início do período e final >= fim) e usa:
 *   - a 1ª faixa: renda até a renda final dela tem o desconto simplificado da faixa (redução total do imposto);
 *   - a última faixa: renda até a renda final dela tem o redutor = valor da redução − (renda × índice);
 *     acima dela não há redução (o desconto simplificado da última faixa vale para a renda acima da 1ª).
 * Faixas no meio seriam ignoradas pelo cálculo; por isso:
 *   - vigência com as duas datas, final >= inicial e sem coincidir com a de outra tabela;
 *   - valor da redução maior que zero; índice maior que zero e menor que 1 (coluna decimal(6,6));
 *   - 1 ou 2 faixas; número da faixa = posição; a 1ª começa em zero; renda final > renda inicial;
 *     a 2ª começa 0,01 depois do fim da 1ª; desconto simplificado maior que zero em cada faixa;
 *   - ALIQUOTA das faixas gravada como zero (o desktop não mostra nem usa a coluna);
 *   - data de cadastro na inclusão; data de alteração em cada alteração;
 *   - a exclusão leva as faixas junto e vale para qualquer tabela, como no desktop (tudo ou nada nos códigos).
 * As regras quebradas viram ErroTabelaReducao com o tipo do problema.
 */

const SITUACOES = filtros.SITUACOES;
const MAX_FAIXAS = 2;
const LIMITE_VALOR = 99999999.99;

/** Regra não atendida. tipo: 'invalido' | 'nao_encontrado'. */
class ErroTabelaReducao extends Error {
	constructor(tipo, mensagem, detalhes = {}) {
		super(mensagem);
		this.tipo = tipo;
		this.detalhes = detalhes;
	}
}

const dataSql = filtros.dataSql;
const codigoReal = (valor) => Number(helper.verificarDecodificarPk(valor)) || 0;
const consultar = (sql, replacements, transaction) => principal.query(sql, { replacements, type: QueryTypes.SELECT, transaction });
const hoje = () => new Date().toLocaleDateString('sv-SE', { timeZone: 'America/Sao_Paulo' });
const dataBr = (iso) => (iso ? String(iso).slice(0, 10).split('-').reverse().join('/') : '');
const centavos = (v) => Math.round(Number(v) * 100);
const seisCasas = (v) => Math.round(Number(v) * 1e6) / 1e6;
const moeda = (v) => Number(v || 0).toLocaleString('pt-BR', { minimumFractionDigits: 2, maximumFractionDigits: 2 });

/** Número vindo da tela (número ou texto "1.234,56"/"1234.56"); NaN quando vazio ou inválido. */
function numero(valor) {
	if (typeof valor === 'number') return valor;
	const texto = String(valor ?? '').trim();
	if (!texto) return NaN;
	const normal = texto.includes(',') ? texto.replace(/\./g, '').replace(',', '.') : texto;
	return /^-?\d+(\.\d+)?$/.test(normal) ? Number(normal) : NaN;
}

/** Data AAAA-MM-DD válida, ou ''. */
function data(valor) {
	const texto = String(valor ?? '').trim().slice(0, 10);
	if (!/^\d{4}-\d{2}-\d{2}$/.test(texto)) return '';
	const d = new Date(texto + 'T12:00:00Z');
	return !Number.isNaN(d.getTime()) && d.toISOString().slice(0, 10) === texto && texto > '1900-01-01' ? texto : '';
}

/** Lê e confere o que veio da tela; devolve os dados e os problemas que não dependem do banco. */
function lerDados(corpo) {
	const problemas = [];
	const inicial = data(corpo.data_vigencia_inicial);
	const final = data(corpo.data_vigencia_final);
	if (!inicial) problemas.push('Informe a data inicial da vigência.');
	if (!final) problemas.push('Informe a data final da vigência.');
	if (inicial && final && final < inicial) problemas.push('A data final da vigência deve ser igual ou posterior à data inicial.');

	const valor = numero(corpo.valor_reducao);
	if (!(valor > 0)) problemas.push('Informe o valor da redução (maior que zero).');
	else if (valor > LIMITE_VALOR) problemas.push(`O valor da redução passa do limite (${moeda(LIMITE_VALOR)}).`);

	const indice = numero(corpo.indice_reducao);
	if (!(indice > 0)) problemas.push('Informe o índice de redução (maior que zero).');
	else if (seisCasas(indice) >= 1) problemas.push('O índice de redução deve ser menor que 1 (ex.: 0,133145).');
	else if (!(seisCasas(indice) > 0)) problemas.push('O índice de redução tem no máximo 6 casas decimais (ex.: 0,133145).');

	const lista = Array.isArray(corpo.faixas) ? corpo.faixas : [];
	if (!lista.length) problemas.push('Inclua ao menos uma faixa.');
	if (lista.length > MAX_FAIXAS) {
		problemas.push(`A tabela pode ter no máximo ${MAX_FAIXAS} faixas: o cálculo do IR usa só a 1ª (redução total) e a última (redução parcial).`);
	}

	// O número da faixa é a posição na lista (como o "Renumerar" do desktop)
	const faixas = lista.slice(0, MAX_FAIXAS).map((f, i) => ({
		faixa: i + 1,
		renda_inicial: numero(f && f.renda_inicial),
		renda_final: numero(f && f.renda_final),
		desconto_simplificado: numero(f && f.desconto_simplificado),
	}));
	faixas.forEach((f, i) => {
		const nome = `Faixa ${f.faixa}`;
		if (Number.isNaN(f.renda_inicial)) f.renda_inicial = 0;
		if (Number.isNaN(f.desconto_simplificado)) f.desconto_simplificado = 0;
		if (!(f.renda_final > 0)) problemas.push(`${nome}: informe a renda final (maior que zero).`);
		if (f.renda_inicial < 0) problemas.push(`${nome}: a renda inicial não pode ser negativa.`);
		if (f.renda_final > 0 && f.renda_final <= f.renda_inicial) problemas.push(`${nome}: a renda final deve ser maior que a renda inicial.`);
		if (f.renda_final > LIMITE_VALOR) problemas.push(`${nome}: a renda final passa do limite (${moeda(LIMITE_VALOR)}).`);
		if (!(f.desconto_simplificado > 0)) problemas.push(`${nome}: informe o desconto simplificado (maior que zero).`);
		else if (f.desconto_simplificado > LIMITE_VALOR) problemas.push(`${nome}: o desconto simplificado passa do limite (${moeda(LIMITE_VALOR)}).`);
		if (i === 0 && f.renda_inicial !== 0) problemas.push('Faixa 1: a renda inicial deve ser zero (a faixa cobre a renda desde o início).');
		const anterior = faixas[i - 1];
		if (anterior && anterior.renda_final > 0) {
			const diferenca = centavos(f.renda_inicial) - centavos(anterior.renda_final);
			if (diferenca !== 1) {
				problemas.push(`${nome}: a renda inicial deve ser ${moeda((centavos(anterior.renda_final) + 1) / 100)} (0,01 depois do fim da faixa ${anterior.faixa}).`);
			}
		}
	});

	faixas.forEach((f) => {
		f.renda_inicial = centavos(f.renda_inicial) / 100;
		f.renda_final = centavos(f.renda_final) / 100;
		f.desconto_simplificado = centavos(f.desconto_simplificado) / 100;
	});
	return {
		dados: {
			data_vigencia_inicial: inicial,
			data_vigencia_final: final,
			valor_reducao: centavos(valor) / 100,
			indice_reducao: seisCasas(indice),
			faixas,
		},
		problemas,
	};
}

/** Tabela cuja vigência coincide com o período (outra que não a atual), ou null. */
async function vigenciaSobreposta(inicial, final, codigoAtual = 0) {
	const [outra] = await consultar(`SELECT ID codigo, ${dataSql('VIGENCIA_INICIAL')} inicial, ${dataSql('VIGENCIA_FINAL')} final
		FROM tabela_reducao WHERE ID <> :codigo AND VIGENCIA_INICIAL <= :final AND VIGENCIA_FINAL >= :inicial
		ORDER BY VIGENCIA_INICIAL LIMIT 1`, { codigo: codigoAtual || 0, inicial, final });
	return outra || null;
}

/** Valida tudo e devolve os dados para gravar, ou lança ErroTabelaReducao('invalido') com a lista completa. */
async function validar(corpo, { codigoAtual = 0 } = {}) {
	const { dados, problemas } = lerDados(corpo || {});
	if (dados.data_vigencia_inicial && dados.data_vigencia_final && dados.data_vigencia_final >= dados.data_vigencia_inicial) {
		const outra = await vigenciaSobreposta(dados.data_vigencia_inicial, dados.data_vigencia_final, codigoAtual);
		if (outra) {
			problemas.push(`A vigência coincide com a da tabela ${helper.verificarCodificarPk(outra.codigo)} (${dataBr(outra.inicial)} a ${dataBr(outra.final)}). `
				+ 'O cálculo do IR escolhe a tabela pela data: ajuste as datas de uma das tabelas.');
		}
	}
	if (problemas.length) throw new ErroTabelaReducao('invalido', problemas.join(' '), { erros: problemas });
	return dados;
}

/** Situação da vigência no dia de hoje. */
function situacaoDe(inicial, final, dia = hoje()) {
	if (inicial && dia < inicial) return 'F';
	if (final && dia > final) return 'E';
	return 'V';
}

/** Faixas das tabelas: Map código → [{ faixa, renda_inicial, renda_final, desconto_simplificado }]. */
async function faixasDas(codigos) {
	const porTabela = new Map();
	if (!codigos.length) return porTabela;
	const linhas = await consultar(`SELECT TABELA tabela, FAIXA faixa, REND_TRIBUTAVEL_INICIAL renda_inicial, REND_TRIBUTAVEL_FINAL renda_final,
		DEDUCAO desconto_simplificado FROM tabela_reducao_faixas WHERE TABELA IN (:codigos) ORDER BY TABELA, FAIXA, REND_TRIBUTAVEL_INICIAL`, { codigos });
	for (const l of linhas) {
		const lista = porTabela.get(Number(l.tabela)) || [];
		lista.push({
			faixa: Number(l.faixa) || 0,
			renda_inicial: Number(l.renda_inicial) || 0,
			renda_final: Number(l.renda_final) || 0,
			desconto_simplificado: Number(l.desconto_simplificado) || 0,
		});
		porTabela.set(Number(l.tabela), lista);
	}
	return porTabela;
}

const numeroOuNulo = (v) => (v === null || v === undefined ? null : Number(v));

/** Linha do banco no formato da tela. */
function formatar(l) {
	const { codigo, ...resto } = l;
	const situacao = l.situacao || situacaoDe(l.data_vigencia_inicial, l.data_vigencia_final);
	return {
		...resto,
		codigo: helper.verificarCodificarPk(codigo),
		valor_reducao: Number(l.valor_reducao) || 0,
		indice_reducao: Number(l.indice_reducao) || 0,
		situacao,
		situacao_nome: SITUACOES[situacao],
		qtd_faixas: Number(l.qtd_faixas) || 0,
		isencao_ate: numeroOuNulo(l.isencao_ate),
		reducao_ate: numeroOuNulo(l.reducao_ate),
		desconto_simplificado: numeroOuNulo(l.desconto_simplificado),
	};
}

const SELECT_BASE = `t.ID codigo, ${dataSql('t.VIGENCIA_INICIAL')} data_vigencia_inicial, ${dataSql('t.VIGENCIA_FINAL')} data_vigencia_final,
	t.VALOR_REDUCAO valor_reducao, t.INDICE_REDUCAO indice_reducao, ${filtros.SITUACAO} situacao,
	${filtros.QTD_FAIXAS} qtd_faixas, ${filtros.ISENCAO_ATE} isencao_ate, ${filtros.REDUCAO_ATE} reducao_ate, ${filtros.DESCONTO} desconto_simplificado,
	${dataSql('t.DATA_CADASTRO')} data_cadastro, ${dataSql('t.DATA_ALTERACAO')} data_alteracao`;

/** Registro com as faixas, no formato da tela e do log; null se não existir. */
async function ler(codigo, transaction) {
	const [linha] = await consultar(`SELECT ${SELECT_BASE} FROM tabela_reducao t WHERE t.ID = :codigo`, { codigo }, transaction);
	if (!linha) return null;
	const faixas = (await faixasDas([codigo])).get(codigo) || [];
	return { ...formatar(linha), faixas };
}

async function lerOuFalhar(codigo) {
	const registro = await ler(codigo);
	if (!registro) throw new ErroTabelaReducao('nao_encontrado', `Tabela de redução do IR ${helper.verificarCodificarPk(codigo)} não encontrada.`);
	return registro;
}

const ORDENACOES = {
	codigo: 't.ID',
	vigencia_inicial: 't.VIGENCIA_INICIAL',
	vigencia_final: 't.VIGENCIA_FINAL',
	situacao: `FIELD(${filtros.SITUACAO}, 'F', 'V', 'E')`,
	valor_reducao: 't.VALOR_REDUCAO',
	indice_reducao: 't.INDICE_REDUCAO',
	faixas: filtros.QTD_FAIXAS,
	isencao_ate: `COALESCE(${filtros.ISENCAO_ATE}, 0)`,
	reducao_ate: `COALESCE(${filtros.REDUCAO_ATE}, 0)`,
	desconto_simplificado: `COALESCE(${filtros.DESCONTO}, 0)`,
};

function ordenacao(ordemPedida, extras) {
	try {
		const pedida = JSON.parse(ordemPedida || '[]')[0];
		const direcao = pedida && String(pedida.ordem).toLowerCase() === 'asc' ? 'ASC' : 'DESC';
		if (pedida && ORDENACOES[pedida.campo]) return `${ORDENACOES[pedida.campo]} ${direcao}, t.VIGENCIA_INICIAL DESC, t.ID DESC`;
		if (pedida && extras.includes(pedida.campo)) return `\`col_${pedida.campo}\` ${direcao}, t.VIGENCIA_INICIAL DESC`;
	} catch (e) { /* ordem inválida: usa a padrão */ }
	// Mais recentes primeiro
	return 't.VIGENCIA_INICIAL DESC, t.ID DESC';
}

/**
 * Listagem: busca (código, ano, data dd/mm/aaaa ou nome da situação), situação (V/F/E), filtro avançado, colunas
 * escolhidas, ordem e página. com_faixas=1 devolve as faixas de cada tabela (relatório em PDF).
 */
async function listar(q, { permitido }) {
	const where = ['1 = 1'];
	const repl = {};
	if (SITUACOES[q.situacao]) {
		where.push(`${filtros.SITUACAO} = :situacao`);
		repl.situacao = q.situacao;
	}
	const texto = String(q.texto || '').trim();
	if (texto) {
		const busca = [];
		const dataBusca = texto.match(/^(\d{1,2})\/(\d{1,2})\/(\d{4})$/);
		if (dataBusca) {
			const iso = data(`${dataBusca[3]}-${dataBusca[2].padStart(2, '0')}-${dataBusca[1].padStart(2, '0')}`);
			if (iso) {
				busca.push(':data_busca BETWEEN t.VIGENCIA_INICIAL AND t.VIGENCIA_FINAL');
				repl.data_busca = iso;
			}
		} else if (/^\d+$/.test(texto)) {
			busca.push('t.ID = :codigo_busca');
			repl.codigo_busca = codigoReal(texto);
			if (texto.length === 4) {
				// Ano: tabelas com vigência em algum dia do ano
				busca.push('(t.VIGENCIA_INICIAL <= :ano_fim AND t.VIGENCIA_FINAL >= :ano_inicio)');
				repl.ano_inicio = `${texto}-01-01`;
				repl.ano_fim = `${texto}-12-31`;
			}
		} else {
			const situacoes = Object.entries(SITUACOES).filter(([, nome]) => nome.toLowerCase().startsWith(texto.toLowerCase())).map(([s]) => s);
			if (situacoes.length) {
				busca.push(`${filtros.SITUACAO} IN (:situacoes_busca)`);
				repl.situacoes_busca = situacoes;
			}
		}
		where.push(busca.length ? `(${busca.join(' OR ')})` : '1 = 0');
	}
	if (q.avancado) {
		try {
			const compilado = compilar(q.avancado, filtros.campos(), { permitido });
			if (compilado.sql) where.push(`(${sqlComValores(compilado, (v) => principal.escape(v))})`);
		} catch (erro) {
			if (erro instanceof ErroFiltro) throw new ErroTabelaReducao('invalido', erro.message, { erros: [erro.message] });
			throw erro;
		}
	}
	const condicao = where.join(' AND ');
	const [{ total }] = await consultar(`SELECT COUNT(*) total FROM tabela_reducao t WHERE ${condicao}`, repl);
	if (q.somente_total === '1') return { total: Number(total) || 0 };

	const catalogo = filtros.colunas();
	const extras = q.colunas ? colunasGrid.colunasValidas(catalogo, q.colunas).filter((c) => catalogo[c].sql) : [];
	const limite = q.limit === undefined ? 100 : parseInt(q.limit, 10);
	const pagina = limite > 0 ? ` LIMIT ${limite} OFFSET ${Math.max(parseInt(q.offset, 10) || 0, 0)}` : '';
	const linhas = await consultar(`SELECT ${SELECT_BASE}${extras.map((c) => `, ${catalogo[c].sql} \`col_${c}\``).join('')}
		FROM tabela_reducao t WHERE ${condicao} ORDER BY ${ordenacao(q.ordem, extras)}${pagina}`, repl);

	const registros = linhas.map(formatar);
	if (q.com_faixas === '1') {
		const faixas = await faixasDas(linhas.map((l) => Number(l.codigo)));
		registros.forEach((r, i) => (r.faixas = faixas.get(Number(linhas[i].codigo)) || []));
	}
	return { total: Number(total) || 0, data: registros };
}

/** Grava as faixas da tabela (as anteriores são apagadas: o número da faixa é a posição). */
async function gravarFaixas(codigo, faixas, transaction) {
	await principal.query('DELETE FROM tabela_reducao_faixas WHERE TABELA = :codigo', { replacements: { codigo }, transaction });
	for (const f of faixas) {
		await principal.query(`INSERT INTO tabela_reducao_faixas (TABELA, FAIXA, REND_TRIBUTAVEL_INICIAL, REND_TRIBUTAVEL_FINAL, ALIQUOTA, DEDUCAO)
			VALUES (:codigo, :faixa, :renda_inicial, :renda_final, 0, :desconto_simplificado)`, { replacements: { codigo, ...f }, transaction });
	}
}

async function incluir(corpo) {
	const dados = await validar(corpo);
	const codigo = await principal.transaction(async (transaction) => {
		const [id] = await principal.query(`INSERT INTO tabela_reducao (VIGENCIA_INICIAL, VIGENCIA_FINAL, VALOR_REDUCAO, INDICE_REDUCAO, DATA_CADASTRO)
			VALUES (:data_vigencia_inicial, :data_vigencia_final, :valor_reducao, :indice_reducao, :hoje)`,
		{ replacements: { ...dados, hoje: hoje() }, type: QueryTypes.INSERT, transaction });
		await gravarFaixas(Number(id), dados.faixas, transaction);
		return Number(id) || 0;
	});
	return lerOuFalhar(codigo);
}

/** Devolve { antes, depois } para o log. */
async function alterar(id, corpo) {
	const codigo = codigoReal(id);
	const antes = await lerOuFalhar(codigo);
	const dados = await validar(corpo, { codigoAtual: codigo });
	await principal.transaction(async (transaction) => {
		await principal.query(`UPDATE tabela_reducao SET VIGENCIA_INICIAL = :data_vigencia_inicial, VIGENCIA_FINAL = :data_vigencia_final,
			VALOR_REDUCAO = :valor_reducao, INDICE_REDUCAO = :indice_reducao, DATA_ALTERACAO = :hoje WHERE ID = :codigo`,
		{ replacements: { ...dados, hoje: hoje(), codigo }, transaction });
		await gravarFaixas(codigo, dados.faixas, transaction);
	});
	return { antes, depois: await ler(codigo) };
}

const descrever = (r) => `${r.codigo} - vigência ${dataBr(r.data_vigencia_inicial)} a ${dataBr(r.data_vigencia_final)}`;

/**
 * Exclui as tabelas informadas com as faixas, como o desktop (qualquer vigência), tudo ou nada: se algum código
 * não existir, nada é excluído. Devolve os registros excluídos (para o log).
 */
async function excluir(ids) {
	const codigos = [...new Set(String(ids).split(',').map(codigoReal).filter((c) => c > 0))];
	if (!codigos.length) throw new ErroTabelaReducao('invalido', 'Informe as tabelas a excluir.');

	const registros = (await Promise.all(codigos.map((c) => ler(c)))).filter(Boolean);
	const encontrados = new Set(registros.map((r) => codigoReal(r.codigo)));
	const faltando = codigos.filter((c) => !encontrados.has(c));
	if (faltando.length) {
		throw new ErroTabelaReducao('nao_encontrado', `Tabela(s) de redução do IR não encontrada(s): ${faltando.join(', ')}. Nada foi excluído.`);
	}

	await principal.transaction(async (transaction) => {
		await principal.query('DELETE FROM tabela_reducao_faixas WHERE TABELA IN (:codigos)', { replacements: { codigos }, transaction });
		await principal.query('DELETE FROM tabela_reducao WHERE ID IN (:codigos)', { replacements: { codigos }, transaction });
	});
	return registros;
}

module.exports = {
	SITUACOES, MAX_FAIXAS, ErroTabelaReducao, lerDados, validar, vigenciaSobreposta, situacaoDe, ler: lerOuFalhar, listar, incluir, alterar, excluir, descrever,
};
