/*
 * Veículos: regras puras das ações do menu de contexto da consulta (SAX desktop VENDAS/VEICULOS.pas, PopupMenu1):
 *
 *   "Histórico..."        -> HistoricoVeicular.pas (TForm_ObsVei): leituras de quilometragem/horímetro com data, contrato
 *                            e observação (tabela publico.obs_vei); a leitura maior que a do cadastro atualiza o último
 *                            atendimento do veículo (cad_veic.ULT_ATENDIMENTO/ULT_KM ou DATA_ULTIMO_HORIMETRO/ULTIMO_HORIMETRO).
 *   "Ordem de Serviço"    -> ordemServico.pas + CadOrdemServicoEquipamentos.pas: ordens de serviço do veículo
 *                            (publico.ordem_servico e ordem_servico_item), com produtos, serviços, mecânico e fornecedor.
 *
 * Sem banco: quem lê e grava é controllers/geral/veiculo_acoes.js. Decisões e diferenças do desktop em
 * docs/veiculos/01_levantamento.md.
 */

const SITUACOES_OS = { ABERTO: 'Aberta', 'EM EXECUCAO': 'Em execução', FINALIZADO: 'Finalizada' };
const DATA_VAZIA = '1899-12-30'; // como o desktop grava data em branco
const MAX_OBSERVACAO = 255; // obs_vei.OBSERVACAO VARCHAR(255)
const MAX_OBS_OS = 5000; // ordem_servico.OBSERVACOES TEXT (limite da tela)
const MAX_OBS_ITEM = 1000;
const MAX_CONTADOR = 99999999; // ULT_KM INT(10) / ULTIMO_HORIMETRO DECIMAL(10,2)
const MAX_ITENS = 200;

const texto = (v) => String(v ?? '').trim();

/** Número digitado na tela ("1.234,5" ou 1234.5). Vazio = 0; inválido = NaN. */
function numero(v) {
	if (typeof v === 'number') return Number.isFinite(v) ? v : NaN;
	const s = texto(v);
	if (!s) return 0;
	// "1.234,5" e "48.350" (ponto de milhar) como digitados no Brasil; "1234.5" como número
	const n = Number(s.includes(',') || /^\d{1,3}(\.\d{3})+$/.test(s) ? s.replace(/\./g, '').replace(',', '.') : s);
	return Number.isFinite(n) ? n : NaN;
}

/** Data ISO válida (AAAA-MM-DD) ou '' (as datas de preenchimento do desktop, 0000-00-00 e 1899-12-30, ficam vazias). */
function dataIso(v) {
	if (v instanceof Date) return Number.isNaN(v.getTime()) ? '' : v.toISOString().slice(0, 10);
	const s = texto(v).slice(0, 10);
	if (!/^\d{4}-\d{2}-\d{2}$/.test(s) || s <= '1900-01-01') return '';
	const d = new Date(`${s}T12:00:00Z`);
	return Number.isNaN(d.getTime()) || d.toISOString().slice(0, 10) !== s ? '' : s;
}

const horas = (controla) => String(controla || '').toUpperCase() === 'HORAS';
/** Unidade do contador do veículo: horímetro (HORAS) ou quilometragem (QUILOMETROS, o padrão do banco). */
const unidade = (controla) => (horas(controla) ? 'h' : 'km');
const nomeContador = (controla) => (horas(controla) ? 'horímetro' : 'quilometragem');
/** Contador gravado: km é inteiro (ULT_KM INT); horímetro com 2 casas. */
const arredondarContador = (valor, controla) => (horas(controla) ? Math.round(valor * 100) / 100 : Math.round(valor));

/**
 * Leitura atual do veículo (o "último atendimento" do desktop), pelo tipo de controle:
 * { data, contador } a partir da linha de cad_veic (colunas em maiúsculas).
 */
function leituraAtual(v, controla) {
	return horas(controla)
		? { data: dataIso(v.DATA_ULTIMO_HORIMETRO), contador: Number(v.ULTIMO_HORIMETRO) || 0 }
		: { data: dataIso(v.ULT_ATENDIMENTO), contador: Number(v.ULT_KM) || 0 };
}

/**
 * Registro do histórico (HistoricoVeicular.pas, SpeedButton3Click), conferido e normalizado.
 *   corpo: { data, contador, contrato_id, observacao }   atual: { data, contador }   hoje: 'AAAA-MM-DD'
 * Devolve { dados: { data, contador, contrato_id, observacao, atualizar }, problemas: [...] }.
 *   atualizar = { data, contador } quando a leitura passa a do cadastro (o desktop atualiza o último atendimento).
 * Regras do desktop: grava se houver data e contador, ou só a observação; com data depois da leitura atual, o contador
 * não pode ser menor; com data antes dela, não pode ser maior. A mais: a data não pode ser futura e o contador é
 * obrigatório quando a data é informada (e vice-versa).
 */
function conferirLeitura(corpo, { atual, controla, hoje }) {
	const problemas = [];
	const observacao = texto(corpo.observacao);
	const data = texto(corpo.data) ? dataIso(corpo.data) : '';
	const contadorBruto = numero(corpo.contador);
	const contrato = Number(corpo.contrato_id) || 0;
	const nome = nomeContador(controla);

	if (texto(corpo.data) && !data) problemas.push('Data da leitura inválida');
	if (!Number.isFinite(contadorBruto) || contadorBruto < 0 || contadorBruto > MAX_CONTADOR) problemas.push(`${nome.charAt(0).toUpperCase()}${nome.slice(1)} inválido(a)`);
	const contador = Number.isFinite(contadorBruto) ? arredondarContador(contadorBruto, controla) : 0;
	if (observacao.length > MAX_OBSERVACAO) problemas.push(`A observação deve ter até ${MAX_OBSERVACAO} caracteres`);
	if (data && hoje && data > hoje) problemas.push('A data da leitura não pode ser futura');
	if (data && !(contador > 0)) problemas.push(`Informe a ${nome} na data da leitura`);
	if (contador > 0 && !data) problemas.push(`Informe a data da ${nome}`);
	if (!observacao && !(data && contador > 0)) problemas.push(`Informe a data e a ${nome}, ou escreva uma observação`);

	if (!problemas.length && data && contador > 0 && atual) {
		if (atual.data && data > atual.data && contador < atual.contador) {
			problemas.push(`A ${nome} é menor que a do cadastro (${formatarContador(atual.contador, controla)} em ${dataBr(atual.data)}); confira a data e a ${nome} informadas`);
		}
		if (atual.data && data < atual.data && contador > atual.contador) {
			problemas.push(`A ${nome} na data informada é maior que a do cadastro (${formatarContador(atual.contador, controla)} em ${dataBr(atual.data)}); confira a data e a ${nome} informadas`);
		}
	}
	const atualizar = !problemas.length && data && contador > (atual ? atual.contador : 0) ? { data, contador } : null;
	return { dados: { data, contador, contrato_id: contrato, observacao, atualizar }, problemas };
}

const dataBr = (d) => (d ? String(d).slice(0, 10).split('-').reverse().join('/') : '');
function formatarContador(valor, controla) {
	const n = Number(valor) || 0;
	return `${n.toLocaleString('pt-BR', { maximumFractionDigits: horas(controla) ? 2 : 0 })} ${unidade(controla)}`;
}

/** Colunas de cad_veic que a leitura atualiza (último atendimento), conforme o controle do veículo. */
function colunasLeitura(controla, { data, contador }) {
	return horas(controla)
		? { DATA_ULTIMO_HORIMETRO: data, ULTIMO_HORIMETRO: contador }
		: { ULT_ATENDIMENTO: data, ULT_KM: contador };
}

/** Leitura da última revisão (ordem de serviço) do veículo. */
function revisaoAtual(v, controla) {
	return horas(controla)
		? { data: dataIso(v.DATA_ULTIMO_HORIMETRO_REVISAO), contador: Number(v.ULTIMO_HORIMETRO_REVISAO) || 0 }
		: { data: dataIso(v.ULT_REVISAO), contador: Number(v.ULT_KM_REV) || 0 };
}

/**
 * Ordem de serviço conferida e normalizada (CadOrdemServicoEquipamentos.pas, btnGravarClick).
 *   corpo: { data_ordem, data_servico, situacao, data_execucao, contador, mecanico_id, fornecedor_id, observacoes,
 *            produtos: [{ produto_id, quantidade }], servicos: [{ servico_id, quantidade, observacao }] }
 *   decimais: casas da quantidade (DECIMAL_PROD_QTDE_COMPRAS da empresa, até 2: QUANTIDADE é FLOAT(10,2))
 * Devolve { dados, produtos, servicos, problemas }.
 * Regras do desktop: um produto ou serviço ao menos; situação diferente de Aberta pede a data de execução; Finalizada
 * pede o contador atual. A mais: quantidade maior que zero e com as casas da empresa (o desktop gravava só a parte
 * inteira), itens repetidos somados, execução não antes da ordem.
 */
function normalizarOS(corpo, { decimais = 2, hoje } = {}) {
	const problemas = [];
	const casas = Math.min(Math.max(parseInt(decimais, 10) || 0, 0), 2);
	const fator = 10 ** casas;

	const dataOrdem = texto(corpo.data_ordem) ? dataIso(corpo.data_ordem) : (hoje || '');
	if (!dataOrdem) problemas.push('Data da ordem inválida');
	const dataServico = texto(corpo.data_servico) ? dataIso(corpo.data_servico) : '';
	if (texto(corpo.data_servico) && !dataServico) problemas.push('Data prevista do serviço inválida');
	const dataExecucao = texto(corpo.data_execucao) ? dataIso(corpo.data_execucao) : '';
	if (texto(corpo.data_execucao) && !dataExecucao) problemas.push('Data de execução inválida');

	const situacao = texto(corpo.situacao || 'ABERTO').toUpperCase();
	if (!SITUACOES_OS[situacao]) problemas.push('Situação inválida');
	if (situacao !== 'ABERTO' && SITUACOES_OS[situacao] && !dataExecucao) problemas.push('Informe a data de execução (obrigatória quando a ordem não está aberta)');
	if (dataExecucao && dataOrdem && dataExecucao < dataOrdem) problemas.push('A data de execução não pode ser antes da data da ordem');
	if (dataExecucao && hoje && dataExecucao > hoje) problemas.push('A data de execução não pode ser futura');

	const contadorBruto = numero(corpo.contador);
	if (!Number.isFinite(contadorBruto) || contadorBruto < 0 || contadorBruto > MAX_CONTADOR) problemas.push('Contador atual inválido');
	const contador = Number.isFinite(contadorBruto) ? Math.max(contadorBruto, 0) : 0;
	if (situacao === 'FINALIZADO' && !(contador > 0)) problemas.push('Informe o contador atual (quilometragem ou horímetro) para finalizar a ordem');

	const observacoes = texto(corpo.observacoes);
	if (observacoes.length > MAX_OBS_OS) problemas.push(`As observações devem ter até ${MAX_OBS_OS} caracteres`);

	const quantidade = (valor, rotulo) => {
		const q = numero(valor);
		if (!Number.isFinite(q) || q <= 0) { problemas.push(`Quantidade inválida em ${rotulo}`); return 0; }
		if (Math.abs(Math.round(q * fator) - q * fator) > 1e-6) problemas.push(`A quantidade de ${rotulo} aceita até ${casas} casa(s) decimal(is)`);
		if (q > 9999999) problemas.push(`Quantidade muito grande em ${rotulo}`);
		return Math.round(q * fator) / fator;
	};
	const juntar = (lista, campo, rotulo, comObs) => {
		const mapa = new Map();
		(Array.isArray(lista) ? lista : []).forEach((item, i) => {
			const codigo = Number(item && item[campo]) || 0;
			if (!codigo) { problemas.push(`Escolha o ${rotulo} da linha ${i + 1}`); return; }
			const q = quantidade(item.quantidade, `${rotulo} ${codigo}`);
			const obs = comObs ? texto(item.observacao) : '';
			if (obs.length > MAX_OBS_ITEM) problemas.push(`A observação do ${rotulo} ${codigo} deve ter até ${MAX_OBS_ITEM} caracteres`);
			const atual = mapa.get(codigo);
			if (atual) {
				atual.quantidade = Math.round((atual.quantidade + q) * fator) / fator;
				if (obs) atual.observacao = [atual.observacao, obs].filter(Boolean).join(' / ');
			} else mapa.set(codigo, { codigo, quantidade: q, observacao: obs });
		});
		return [...mapa.values()];
	};
	const produtos = juntar(corpo.produtos, 'produto_id', 'produto', false);
	const servicos = juntar(corpo.servicos, 'servico_id', 'serviço', true);
	if (!produtos.length && !servicos.length) problemas.push('Inclua ao menos um produto ou um serviço');
	if (produtos.length + servicos.length > MAX_ITENS) problemas.push(`A ordem aceita até ${MAX_ITENS} itens`);

	return {
		dados: {
			data_ordem: dataOrdem, data_servico: dataServico, data_execucao: dataExecucao, situacao, contador, observacoes,
			mecanico_id: Number(corpo.mecanico_id) || 0, fornecedor_id: Number(corpo.fornecedor_id) || 0,
		},
		produtos, servicos, problemas,
	};
}

/**
 * O que a ordem de serviço grava no veículo quando informa o contador (o desktop grava a "última revisão").
 *   os: { contador, data_execucao, data_ordem }   veiculo: linha de cad_veic   controla: QUILOMETROS | HORAS
 * Devolve as colunas de cad_veic a atualizar ({} quando nada muda):
 *   - última revisão = contador e data da ordem (execução, ou a da ordem), se não for mais antiga que a revisão gravada;
 *   - último atendimento também, se o contador passar a leitura atual e a data não for anterior a ela.
 * Diferenças do desktop (docs/veiculos/01_levantamento.md): o desktop compara o controle com 'QUILOMETRO' (sem o S) e,
 * por isso, nunca gravava o contador dos veículos por quilometragem; e, ao incluir uma ordem, copiava a revisão anterior
 * para o último atendimento (podendo baixar a quilometragem) — no SAX Web o último atendimento só sobe.
 */
function contadoresDaOS(os, veiculo, controla) {
	const contador = arredondarContador(Number(os.contador) || 0, controla);
	if (!(contador > 0)) return {};
	const data = os.data_execucao || os.data_ordem;
	const colunas = {};
	const revisao = revisaoAtual(veiculo, controla);
	if (!revisao.data || data >= revisao.data) {
		Object.assign(colunas, horas(controla)
			? { ULTIMO_HORIMETRO_REVISAO: contador, DATA_ULTIMO_HORIMETRO_REVISAO: data }
			: { ULT_KM_REV: contador, ULT_REVISAO: data });
	}
	const atual = leituraAtual(veiculo, controla);
	if (contador > atual.contador && (!atual.data || data >= atual.data)) Object.assign(colunas, colunasLeitura(controla, { data, contador }));
	return colunas;
}

module.exports = {
	SITUACOES_OS, DATA_VAZIA, MAX_OBSERVACAO,
	numero, dataIso, dataBr, unidade, nomeContador, formatarContador, leituraAtual, revisaoAtual, colunasLeitura,
	conferirLeitura, normalizarOS, contadoresDaOS,
};
