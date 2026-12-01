const { QueryTypes } = require('sequelize');
const principal = require('../../databases/sq_principal');
const helper = require('../../utils/helper.util');
const { compilar, sqlComValores, ErroFiltro } = require('../../utils/filtro_avancado');
const colunasGrid = require('../../utils/colunas_grid');
const filtros = require('../../controllers/imobiliaria/tabela_irpf_filtros');

/*
 * Imobiliária > Cadastros > Tabela do imposto de renda - pessoa física (SAX desktop:
 * _Shared/forms_cadastro/u_cadastrotabelairpf.pas, forms_consulta/u_consultatabelairpf.pas e
 * data_module/u_dm_tabelairpf.pas): regras do cadastro, sem HTTP. Tabelas principal.tabela_irpf (cabeçalho) e
 * principal.tabela_irpf_faixas (faixas, ligadas por LIG_ID_TABELA, sem chave estrangeira).
 *
 * Os cálculos do desktop (holerite, IRPF da imobiliária, ordens de repasse e de locação) escolhem a tabela pela
 * data (vigência inicial <= início do período e final >= fim do período) e a faixa pela primeira, em ordem de
 * número, cuja base final cobre o valor. Por isso:
 *   - vigência com as duas datas, final >= inicial e sem coincidir com a de outra tabela;
 *   - dedução por dependente maior que zero;
 *   - ao menos uma faixa; número da faixa = posição (1, 2, 3...); base final > base inicial; base final única;
 *     alíquota de 0 a 99,99 (base inicial > 0 exige alíquota > 0; alíquota > 0 exige parcela a deduzir > 0);
 *   - faixas contínuas: cada uma começa depois do fim da anterior, sem intervalo maior que 0,01;
 *   - MENSAL_ANUAL = 'M' na inclusão (nenhum cálculo lê o campo; todos tratam a tabela como mensal);
 *   - data de cadastro e de alteração na inclusão; data de alteração em cada alteração;
 *   - só exclui tabela com vigência futura (as vigentes e encerradas já valeram para cálculos de IR); a exclusão
 *     leva as faixas junto (o desktop deixava as faixas soltas).
 * As regras quebradas viram ErroTabelaIrpf com o tipo do problema.
 */

const SITUACOES = filtros.SITUACOES;
const MAX_FAIXAS = 20;

/** Regra não atendida. tipo: 'invalido' | 'nao_encontrado' | 'em_uso'. */
class ErroTabelaIrpf extends Error {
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

	const deducao = numero(corpo.deducao_dependente);
	if (!(deducao > 0)) problemas.push('Informe a dedução por dependente (maior que zero).');
	else if (deducao > 99999999.99) problemas.push('A dedução por dependente passa do limite (99.999.999,99).');

	const lista = Array.isArray(corpo.faixas) ? corpo.faixas : [];
	if (!lista.length) problemas.push('Inclua ao menos uma faixa.');
	if (lista.length > MAX_FAIXAS) problemas.push(`A tabela pode ter no máximo ${MAX_FAIXAS} faixas.`);

	// O número da faixa é a posição na lista (como o "Renumerar" do desktop)
	const faixas = lista.slice(0, MAX_FAIXAS).map((f, i) => ({
		faixa: i + 1,
		valor_inicial: numero(f && f.valor_inicial),
		valor_final: numero(f && f.valor_final),
		aliquota: numero(f && f.aliquota),
		deducao: numero(f && f.deducao),
	}));
	faixas.forEach((f, i) => {
		const nome = `Faixa ${f.faixa}`;
		if (Number.isNaN(f.valor_inicial)) f.valor_inicial = 0;
		if (Number.isNaN(f.aliquota)) f.aliquota = 0;
		if (Number.isNaN(f.deducao)) f.deducao = 0;
		if (!(f.valor_final > 0)) problemas.push(`${nome}: informe a base final (maior que zero).`);
		if (f.valor_inicial < 0) problemas.push(`${nome}: a base inicial não pode ser negativa.`);
		if (f.valor_final > 0 && f.valor_final <= f.valor_inicial) problemas.push(`${nome}: a base final deve ser maior que a base inicial.`);
		if (f.valor_final > 99999999.99) problemas.push(`${nome}: a base final passa do limite (99.999.999,99).`);
		if (f.aliquota < 0 || f.aliquota > 99.99) problemas.push(`${nome}: a alíquota deve ficar entre 0 e 99,99%.`);
		if (f.deducao < 0) problemas.push(`${nome}: a parcela a deduzir não pode ser negativa.`);
		if (f.valor_inicial > 0 && f.aliquota === 0) problemas.push(`${nome}: com base inicial maior que zero, a alíquota deve ser maior que zero.`);
		if (f.aliquota > 0 && f.deducao === 0) problemas.push(`${nome}: com alíquota maior que zero, informe a parcela a deduzir.`);
		const anterior = faixas[i - 1];
		if (anterior && anterior.valor_final > 0) {
			const diferenca = centavos(f.valor_inicial) - centavos(anterior.valor_final);
			if (diferenca <= 0) problemas.push(`${nome}: a base inicial (${moeda(f.valor_inicial)}) deve ser maior que a base final da faixa ${anterior.faixa} (${moeda(anterior.valor_final)}).`);
			else if (diferenca > 1) problemas.push(`${nome}: há um intervalo sem faixa entre ${moeda(anterior.valor_final)} (fim da faixa ${anterior.faixa}) e ${moeda(f.valor_inicial)}; a base inicial deve ser ${moeda((centavos(anterior.valor_final) + 1) / 100)}.`);
		}
	});
	const finais = faixas.map((f) => centavos(f.valor_final)).filter((v) => v > 0);
	if (new Set(finais).size !== finais.length) problemas.push('Há faixas com a mesma base final.');

	faixas.forEach((f) => {
		f.valor_inicial = centavos(f.valor_inicial) / 100;
		f.valor_final = centavos(f.valor_final) / 100;
		f.aliquota = centavos(f.aliquota) / 100;
		f.deducao = centavos(f.deducao) / 100;
	});
	return { dados: { data_vigencia_inicial: inicial, data_vigencia_final: final, deducao_dependente: centavos(deducao) / 100, faixas }, problemas };
}

/** Tabela cuja vigência coincide com o período (outra que não a atual), ou null. */
async function vigenciaSobreposta(inicial, final, codigoAtual = 0) {
	const [outra] = await consultar(`SELECT ID_TABELA codigo, ${dataSql('DATA_VIGENCIA_INICIAL')} inicial, ${dataSql('DATA_VIGENCIA_FINAL')} final
		FROM tabela_irpf WHERE ID_TABELA <> :codigo AND DATA_VIGENCIA_INICIAL <= :final AND DATA_VIGENCIA_FINAL >= :inicial
		ORDER BY DATA_VIGENCIA_INICIAL LIMIT 1`, { codigo: codigoAtual || 0, inicial, final });
	return outra || null;
}

/** Valida tudo e devolve os dados para gravar, ou lança ErroTabelaIrpf('invalido') com a lista completa. */
async function validar(corpo, { codigoAtual = 0 } = {}) {
	const { dados, problemas } = lerDados(corpo || {});
	if (dados.data_vigencia_inicial && dados.data_vigencia_final && dados.data_vigencia_final >= dados.data_vigencia_inicial) {
		const outra = await vigenciaSobreposta(dados.data_vigencia_inicial, dados.data_vigencia_final, codigoAtual);
		if (outra) {
			problemas.push(`A vigência coincide com a da tabela ${helper.verificarCodificarPk(outra.codigo)} (${dataBr(outra.inicial)} a ${dataBr(outra.final)}). `
				+ 'Os cálculos escolhem a tabela pela data: ajuste as datas de uma das tabelas.');
		}
	}
	if (problemas.length) throw new ErroTabelaIrpf('invalido', problemas.join(' '), { erros: problemas });
	return dados;
}

/** Situação da vigência no dia de hoje. */
function situacaoDe(inicial, final, dia = hoje()) {
	if (inicial && dia < inicial) return 'F';
	if (final && dia > final) return 'E';
	return 'V';
}

/** Faixas das tabelas: Map código → [{ faixa, valor_inicial, ... }]. */
async function faixasDas(codigos) {
	const porTabela = new Map();
	if (!codigos.length) return porTabela;
	const linhas = await consultar(`SELECT LIG_ID_TABELA tabela, FAIXA faixa, COALESCE(VALOR_INICIAL, 0) valor_inicial, VALOR_FINAL valor_final,
		ALIQUOTA aliquota, DEDUCAO deducao FROM tabela_irpf_faixas WHERE LIG_ID_TABELA IN (:codigos) ORDER BY LIG_ID_TABELA, FAIXA, VALOR_INICIAL`, { codigos });
	for (const l of linhas) {
		const lista = porTabela.get(Number(l.tabela)) || [];
		lista.push({
			faixa: Number(l.faixa) || 0,
			valor_inicial: Number(l.valor_inicial) || 0,
			valor_final: Number(l.valor_final) || 0,
			aliquota: Number(l.aliquota) || 0,
			deducao: Number(l.deducao) || 0,
		});
		porTabela.set(Number(l.tabela), lista);
	}
	return porTabela;
}

/** Linha do banco no formato da tela. */
function formatar(l) {
	const { codigo, ...resto } = l;
	return {
		...resto,
		codigo: helper.verificarCodificarPk(codigo),
		deducao_dependente: Number(l.deducao_dependente) || 0,
		situacao: l.situacao || situacaoDe(l.data_vigencia_inicial, l.data_vigencia_final),
		situacao_nome: SITUACOES[l.situacao || situacaoDe(l.data_vigencia_inicial, l.data_vigencia_final)],
		qtd_faixas: Number(l.qtd_faixas) || 0,
		isencao_ate: l.isencao_ate === null || l.isencao_ate === undefined ? null : Number(l.isencao_ate),
		aliquota_maxima: Number(l.aliquota_maxima) || 0,
	};
}

const SELECT_BASE = `t.ID_TABELA codigo, ${dataSql('t.DATA_VIGENCIA_INICIAL')} data_vigencia_inicial, ${dataSql('t.DATA_VIGENCIA_FINAL')} data_vigencia_final,
	t.VALOR_DEDUCAO_DEPENDENTE deducao_dependente, t.MENSAL_ANUAL mensal_anual, ${filtros.SITUACAO} situacao,
	${filtros.QTD_FAIXAS} qtd_faixas, ${filtros.ISENCAO_ATE} isencao_ate, ${filtros.ALIQUOTA_MAXIMA} aliquota_maxima,
	${dataSql('t.DATA_CADASTRO')} data_cadastro, ${dataSql('t.DATA_ALTERACAO')} data_alteracao`;

/** Registro com as faixas, no formato da tela e do log; null se não existir. */
async function ler(codigo, transaction) {
	const [linha] = await consultar(`SELECT ${SELECT_BASE} FROM tabela_irpf t WHERE t.ID_TABELA = :codigo`, { codigo }, transaction);
	if (!linha) return null;
	const faixas = (await faixasDas([codigo])).get(codigo) || [];
	return { ...formatar(linha), faixas };
}

async function lerOuFalhar(codigo) {
	const registro = await ler(codigo);
	if (!registro) throw new ErroTabelaIrpf('nao_encontrado', `Tabela de IRPF ${helper.verificarCodificarPk(codigo)} não encontrada.`);
	return registro;
}

const ORDENACOES = {
	codigo: 't.ID_TABELA',
	vigencia_inicial: 't.DATA_VIGENCIA_INICIAL',
	vigencia_final: 't.DATA_VIGENCIA_FINAL',
	situacao: `FIELD(${filtros.SITUACAO}, 'F', 'V', 'E')`,
	deducao_dependente: 't.VALOR_DEDUCAO_DEPENDENTE',
	faixas: filtros.QTD_FAIXAS,
	isencao_ate: `COALESCE(${filtros.ISENCAO_ATE}, 0)`,
	aliquota_maxima: `COALESCE(${filtros.ALIQUOTA_MAXIMA}, 0)`,
};

function ordenacao(ordemPedida, extras) {
	try {
		const pedida = JSON.parse(ordemPedida || '[]')[0];
		const direcao = pedida && String(pedida.ordem).toLowerCase() === 'asc' ? 'ASC' : 'DESC';
		if (pedida && ORDENACOES[pedida.campo]) return `${ORDENACOES[pedida.campo]} ${direcao}, t.DATA_VIGENCIA_INICIAL DESC, t.ID_TABELA DESC`;
		if (pedida && extras.includes(pedida.campo)) return `\`col_${pedida.campo}\` ${direcao}, t.DATA_VIGENCIA_INICIAL DESC`;
	} catch (e) { /* ordem inválida: usa a padrão */ }
	// Mais recentes primeiro
	return 't.DATA_VIGENCIA_INICIAL DESC, t.ID_TABELA DESC';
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
				busca.push(':data_busca BETWEEN t.DATA_VIGENCIA_INICIAL AND t.DATA_VIGENCIA_FINAL');
				repl.data_busca = iso;
			}
		} else if (/^\d+$/.test(texto)) {
			busca.push('t.ID_TABELA = :codigo_busca');
			repl.codigo_busca = codigoReal(texto);
			if (texto.length === 4) {
				// Ano: tabelas com vigência em algum dia do ano
				busca.push('(t.DATA_VIGENCIA_INICIAL <= :ano_fim AND t.DATA_VIGENCIA_FINAL >= :ano_inicio)');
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
			if (erro instanceof ErroFiltro) throw new ErroTabelaIrpf('invalido', erro.message, { erros: [erro.message] });
			throw erro;
		}
	}
	const condicao = where.join(' AND ');
	const [{ total }] = await consultar(`SELECT COUNT(*) total FROM tabela_irpf t WHERE ${condicao}`, repl);
	if (q.somente_total === '1') return { total: Number(total) || 0 };

	const catalogo = filtros.colunas();
	const extras = q.colunas ? colunasGrid.colunasValidas(catalogo, q.colunas).filter((c) => catalogo[c].sql) : [];
	const limite = q.limit === undefined ? 100 : parseInt(q.limit, 10);
	const pagina = limite > 0 ? ` LIMIT ${limite} OFFSET ${Math.max(parseInt(q.offset, 10) || 0, 0)}` : '';
	const linhas = await consultar(`SELECT ${SELECT_BASE}${extras.map((c) => `, ${catalogo[c].sql} \`col_${c}\``).join('')}
		FROM tabela_irpf t WHERE ${condicao} ORDER BY ${ordenacao(q.ordem, extras)}${pagina}`, repl);

	const registros = linhas.map(formatar);
	if (q.com_faixas === '1') {
		const faixas = await faixasDas(linhas.map((l) => Number(l.codigo)));
		registros.forEach((r, i) => (r.faixas = faixas.get(Number(linhas[i].codigo)) || []));
	}
	return { total: Number(total) || 0, data: registros };
}

/** Grava as faixas da tabela (as anteriores são apagadas: o número da faixa é a posição). */
async function gravarFaixas(codigo, faixas, transaction) {
	await principal.query('DELETE FROM tabela_irpf_faixas WHERE LIG_ID_TABELA = :codigo', { replacements: { codigo }, transaction });
	for (const f of faixas) {
		await principal.query(`INSERT INTO tabela_irpf_faixas (LIG_ID_TABELA, FAIXA, VALOR_INICIAL, VALOR_FINAL, ALIQUOTA, DEDUCAO)
			VALUES (:codigo, :faixa, :valor_inicial, :valor_final, :aliquota, :deducao)`, { replacements: { codigo, ...f }, transaction });
	}
}

async function incluir(corpo) {
	const dados = await validar(corpo);
	const codigo = await principal.transaction(async (transaction) => {
		const [id] = await principal.query(`INSERT INTO tabela_irpf (DATA_VIGENCIA_INICIAL, DATA_VIGENCIA_FINAL, VALOR_DEDUCAO_DEPENDENTE, MENSAL_ANUAL, DATA_CADASTRO, DATA_ALTERACAO)
			VALUES (:data_vigencia_inicial, :data_vigencia_final, :deducao_dependente, 'M', :hoje, :hoje)`,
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
		await principal.query(`UPDATE tabela_irpf SET DATA_VIGENCIA_INICIAL = :data_vigencia_inicial, DATA_VIGENCIA_FINAL = :data_vigencia_final,
			VALOR_DEDUCAO_DEPENDENTE = :deducao_dependente, DATA_ALTERACAO = :hoje WHERE ID_TABELA = :codigo`,
		{ replacements: { ...dados, hoje: hoje(), codigo }, transaction });
		await gravarFaixas(codigo, dados.faixas, transaction);
	});
	return { antes, depois: await ler(codigo) };
}

const descrever = (r) => `${r.codigo} - vigência ${dataBr(r.data_vigencia_inicial)} a ${dataBr(r.data_vigencia_final)}`;

/**
 * Exclui as tabelas informadas, tudo ou nada: se alguma não existir ou já tiver começado a valer (vigente ou
 * encerrada), nenhuma é excluída. Devolve os registros excluídos (para o log).
 */
async function excluir(ids) {
	const codigos = [...new Set(String(ids).split(',').map(codigoReal).filter((c) => c > 0))];
	if (!codigos.length) throw new ErroTabelaIrpf('invalido', 'Informe as tabelas a excluir.');

	const registros = (await Promise.all(codigos.map((c) => ler(c)))).filter(Boolean);
	const encontrados = new Set(registros.map((r) => codigoReal(r.codigo)));
	const faltando = codigos.filter((c) => !encontrados.has(c));
	if (faltando.length) throw new ErroTabelaIrpf('nao_encontrado', `Tabela(s) de IRPF não encontrada(s): ${faltando.join(', ')}. Nada foi excluído.`);

	const dia = hoje();
	const bloqueados = registros
		.filter((r) => r.data_vigencia_inicial && r.data_vigencia_inicial <= dia)
		.map((r) => ({
			codigo: r.codigo,
			nome: descrever(r),
			usos: [r.situacao === 'E' ? 'vigência encerrada: já valeu para cálculos de IR' : 'vigente: já vale para os cálculos de IR'],
		}));
	if (bloqueados.length) {
		const lista = bloqueados.map((b) => `tabela ${b.nome} (${b.usos[0]})`).join('; ');
		throw new ErroTabelaIrpf('em_uso', `Nenhuma tabela foi excluída. Só tabelas com vigência futura podem ser excluídas: ${lista}. `
			+ 'Para trocar uma tabela em vigor, encerre a vigência dela e cadastre a nova a partir do dia seguinte.', { bloqueados });
	}

	await principal.transaction(async (transaction) => {
		await principal.query('DELETE FROM tabela_irpf_faixas WHERE LIG_ID_TABELA IN (:codigos)', { replacements: { codigos }, transaction });
		await principal.query('DELETE FROM tabela_irpf WHERE ID_TABELA IN (:codigos)', { replacements: { codigos }, transaction });
	});
	return registros;
}

module.exports = {
	SITUACOES, MAX_FAIXAS, ErroTabelaIrpf, lerDados, validar, vigenciaSobreposta, situacaoDe, ler: lerOuFalhar, listar, incluir, alterar, excluir, descrever,
};
