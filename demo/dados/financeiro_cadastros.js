// Financeiro > Cadastros: Cotação de sucata, Despesas de viagem, Índice financeiro, Feriados e Redes e bandeiras de cartão.
// Gravados pela API demo (o histórico tem inclusões e alterações reais); os vínculos que só o desktop grava (solicitação
// de viagem, título com índice, cartão com bandeira, feriado do Pedagógico) vão por SQL, para os prints da exclusão
// bloqueada (409) e do registro só leitura.
//   - Cotações: 10 semanas até hoje (a de hoje é a vigente), uma futura e uma alterada (histórico);
//   - Despesas: 6 tipos, um inativo; Alimentação e Hospedagem usadas numa solicitação de viagem;
//   - Índices: IGP-M (12 meses, em 2 títulos a receber), IPCA (6 meses), INPC sem meses e um inativo;
//   - Feriados: nacionais do ano na empresa 1, recesso de vários dias, um inativo, um da empresa 2 e um do Pedagógico;
//   - Redes e bandeiras: Cielo, Stone, Rede, Getnet e uma rede sem bandeiras; bandeiras por rede e sem rede; um cartão
//     da conta movimento com a bandeira Visa Crédito da Cielo.
// Tela cujo banco não tem a tabela (ex.: sem _pedagogico ou sem as tabelas de bandeiras) é pulada com aviso.
// Roda depois de financeiro.js, receber_acoes.js, conciliadora.js e empresas.js.
const u = require('./util');

const T = u.T;
const ano = () => Number(u.dia(0).slice(0, 4));
const mesDe = (deslocamentoMeses) => {
	const d = new Date(u.dia(0) + 'T12:00:00');
	d.setDate(1); d.setMonth(d.getMonth() + deslocamentoMeses);
	return d.toLocaleDateString('sv-SE').slice(0, 7);
};

async function existeColuna(banco, tabela, coluna) {
	const [l] = await u.sql('SELECT COUNT(*) qtd FROM information_schema.columns WHERE table_schema = ? AND table_name = ? AND column_name = ?',
		[`${u.PREFIXO}_${banco}`, tabela, coluna]);
	return l.qtd > 0;
}

async function cotacoes(ctx) {
	if (!(await u.existeTabela('principal', 'cotacao_sucata'))) return ctx.avisos.push('Cotação de sucata: o banco demo não tem a tabela cotacao_sucata.');
	const valores = [2.09, 2.15, 2.15, 2.22, 2.18, 2.31, 2.29, 2.41, 2.38, 2.4];
	let ultima = null;
	for (let i = 0; i < valores.length; i++) {
		ultima = u.idDe(await u.api('POST', '/cotacao_sucata/', { data: u.dia(-7 * (valores.length - 1 - i)), valor: valores[i] }));
	}
	// A de hoje foi corrigida depois (aparece no histórico) e há uma programada para a semana que vem
	await u.api('PUT', `/cotacao_sucata/${ultima}`, { data: u.dia(0), valor: 2.45 });
	await u.api('POST', '/cotacao_sucata/', { data: u.dia(7), valor: 2.5 });
	ctx.contagem['Cotações de sucata'] = valores.length + 1;
}

async function despesas(ctx) {
	if (!(await u.existeTabela('financeiro', 'despesas_viagem'))) return ctx.avisos.push('Despesas de viagem: o banco demo não tem a tabela despesas_viagem.');
	const lista = [['Alimentação', 80], ['Hospedagem', 220], ['Combustível', 0], ['Pedágio', 35.5], ['Diária de viagem', 150], ['Estacionamento', 25, 'N']];
	const codigos = {};
	for (const [descricao, valor, ativo] of lista) {
		codigos[descricao] = u.idDe(await u.api('POST', '/despesa_viagem/', { descricao, valor, ativo: ativo || 'S' }));
	}
	await u.api('PUT', `/despesa_viagem/${codigos.Hospedagem}`, { descricao: 'Hospedagem', valor: 240, ativo: 'S' });

	if (await u.existeTabela('financeiro', 'cad_solicitacao_viagem') && await u.existeTabela('financeiro', 'item_solicitacao_viagem')) {
		await u.inserir('financeiro', 'cad_solicitacao_viagem', [{
			FILIAL_ID: 1, VENDEDOR_ID: 1, CADASTRO_SOLICITANTE_ID: 1, DATA_SAIDA: u.dia(5), DATA_RETORNO: u.dia(7), DATA_CADASTRO: u.dia(-2),
			DATA_ALTERACAO: u.dia(-2), HORA_SAIDA: '07:00', HORA_RETORNO: '18:00', DESTINO: 'Visita a clientes em Curitiba',
			SOLICITA_ADIANTAMENTO: 'S', VALOR_ADIANTAMENTO: 640, STATUS: 'AGUARDANDO',
		}]);
		const [s] = await u.sql(`SELECT MAX(ID) id FROM ${T('financeiro', 'cad_solicitacao_viagem')}`);
		await u.inserir('financeiro', 'item_solicitacao_viagem', [
			{ SOLICITACAO_VIAGEM_ID: s.id, DESPESAS_VIAGEM_ID: codigos['Alimentação'], QUANTIDADE: 2, VALOR_UNITARIO: 80, VALOR_TOTAL: 160 },
			{ SOLICITACAO_VIAGEM_ID: s.id, DESPESAS_VIAGEM_ID: codigos.Hospedagem, QUANTIDADE: 2, VALOR_UNITARIO: 240, VALOR_TOTAL: 480 },
		]);
	}
	ctx.contagem['Despesas de viagem'] = lista.length;
}

async function indices(ctx) {
	if (!(await u.existeTabela('financeiro', 'indice_financeiro'))) return ctx.avisos.push('Índice financeiro: o banco demo não tem a tabela indice_financeiro.');
	const igpm = [0.45, 0.38, -0.12, 0.27, 0.51, 0.33, -0.08, 0.19, 0.42, 0.36, 0.29, 0.47];
	const ipca = [0.39, 0.44, 0.31, 0.28, 0.35, 0.41];
	const meses = (valores) => valores.map((valor, i) => ({ mes: mesDe(-(valores.length - i)), valor }));
	const codIgpm = u.idDe(await u.api('POST', '/indice_financeiro/', { descricao: 'IGP-M (FGV)', ativo: 'S', meses: meses(igpm).slice(0, 11) }));
	// O último mês foi incluído depois (aparece no histórico)
	await u.api('PUT', `/indice_financeiro/${codIgpm}`, { descricao: 'IGP-M (FGV)', ativo: 'S', meses: meses(igpm) });
	await u.api('POST', '/indice_financeiro/', { descricao: 'IPCA', ativo: 'S', meses: meses(ipca) });
	await u.api('POST', '/indice_financeiro/', { descricao: 'INPC', ativo: 'S', meses: [] });
	await u.api('POST', '/indice_financeiro/', { descricao: 'Índice antigo', ativo: 'N', meses: [{ mes: `${ano() - 2}-01`, valor: 0.5 }, { mes: `${ano() - 2}-02`, valor: 0.42 }, { mes: `${ano() - 2}-03`, valor: 0.38 }] });

	// Dois títulos a receber atualizados pelo IGP-M: a exclusão do índice fica bloqueada
	if (await existeColuna('financeiro', 'ct_receb', 'INDICE_FINANCEIRO_ID')) {
		await u.sql(`UPDATE ${T('financeiro', 'ct_receb')} SET INDICE_FINANCEIRO_ID = ? WHERE COALESCE(VALOR_PAGO, 0) = 0 ORDER BY CODIGO DESC LIMIT 2`, [codIgpm]);
	}
	ctx.contagem['Índices financeiros'] = 4;
}

async function feriados(ctx) {
	if (!(await u.existeTabela('pedagogico', 'feriado'))) return ctx.avisos.push('Feriados: o banco demo não tem o banco _pedagogico com a tabela feriado (rode de novo o criar_bancos.sh).');
	const a = ano();
	const nacionais = [['Confraternização Universal', '01-01'], ['Tiradentes', '04-21'], ['Dia do Trabalho', '05-01'], ['Independência do Brasil', '09-07'],
		['Nossa Senhora Aparecida', '10-12'], ['Finados', '11-02'], ['Proclamação da República', '11-15'], ['Natal', '12-25']];
	let natal = null;
	for (const [descricao, dia] of nacionais) {
		natal = u.idDe(await u.api('POST', '/feriado/', { filial: 1, descricao, data_inicial: `${a}-${dia}`, data_final: `${a}-${dia}`, administrativo: 'S', ativo: 'S' }));
	}
	await u.api('PUT', `/feriado/${natal}`, { filial: 1, descricao: 'Natal', data_inicial: `${a}-12-25`, data_final: `${a}-12-25`, administrativo: 'S', ativo: 'S' });
	await u.api('POST', '/feriado/', { filial: 1, descricao: 'Recesso de fim de ano', data_inicial: `${a}-12-26`, data_final: `${a}-12-31`, administrativo: 'S', ativo: 'S' });
	await u.api('POST', '/feriado/', { filial: 1, descricao: 'Aniversário da cidade', data_inicial: `${a}-05-10`, data_final: `${a}-05-10`, administrativo: 'S', ativo: 'N' });
	await u.api('POST', '/feriado/', { filial: 2, descricao: 'Aniversário de Londrina', data_inicial: `${a}-12-10`, data_final: `${a}-12-10`, administrativo: 'S', ativo: 'S' });
	// Feriado do Pedagógico (aulas): a web só consulta; alterar e excluir só pelo desktop
	await u.inserir('pedagogico', 'feriado', [{
		LIG_ID_EMPRESA: 1, DESCRICAO: 'Semana de provas (sem aulas regulares)', TIPO_PEDAGOGICO: 'True', TIPO_ADMINISTRATIVO: 'False',
		PERIODO_INICIAL: `${a}-11-23`, PERIODO_FINAL: `${a}-11-27`, REPLICAR_PERFIL: 'False', SITUACAO: 'True', DATA_CADASTRO: u.dia(-20), SINCRONIZADO: 0, TURMA_ID: 0,
	}]);
	ctx.contagem['Feriados'] = nacionais.length + 4;
}

async function bandeiras(ctx) {
	if (!(await u.existeTabela('financeiro', 'ct_cartao_bandeira'))) return ctx.avisos.push('Redes e bandeiras: o banco demo não tem as tabelas (rode scripts_banco/script_cartao_bandeiras.sql no demo).');
	const redes = {};
	for (const nome of ['Cielo', 'Stone', 'Rede', 'Getnet', 'Banco Exemplo']) redes[nome] = u.idDe(await u.api('POST', '/cartao_bandeira/redes', { nome }));
	const lista = [
		['Cielo', '02', 'Visa'], ['Cielo', '02', 'Mastercard'], ['Cielo', '02', 'Elo'], ['Cielo', '01', 'Visa Electron'], ['Cielo', '01', 'Maestro'],
		['Stone', '02', 'Visa'], ['Stone', '06', 'Pix'], ['Rede', '02', 'Mastercard'], ['Getnet', '01', 'Elo Débito'],
		[null, '02', 'Visa'], [null, '02', 'Mastercard'], [null, '03', 'Alelo'],
	];
	const codigos = [];
	for (const [rede, tipo, nome] of lista) codigos.push(u.idDe(await u.api('POST', '/cartao_bandeira/', { rede_id: rede ? redes[rede] : 0, tipo, nome })));
	// Nome corrigido depois (aparece no histórico)
	await u.api('PUT', `/cartao_bandeira/${codigos[3]}`, { rede_id: redes.Cielo, tipo: '01', nome: 'Visa Débito' });
	// Um cartão da conta movimento com a bandeira Visa Crédito · Cielo: exclusão bloqueada (409)
	if (await existeColuna('financeiro', 'ct_cartao', 'BANDEIRA_ID')) {
		await u.sql(`UPDATE ${T('financeiro', 'ct_cartao')} SET BANDEIRA_ID = ? WHERE TIPO_CAR = 'C' ORDER BY CODIGO LIMIT 1`, [codigos[0]]).catch(() =>
			u.sql(`UPDATE ${T('financeiro', 'ct_cartao')} SET BANDEIRA_ID = ? WHERE TIPO_CAR = 'C' LIMIT 1`, [codigos[0]]));
	}
	ctx.contagem['Redes e bandeiras de cartão'] = lista.length;
}

async function gerar(ctx) {
	await cotacoes(ctx);
	await despesas(ctx);
	await indices(ctx);
	await feriados(ctx);
	await bandeiras(ctx);
}

module.exports = { gerar };
