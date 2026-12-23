const { OPCOES_PADRAO } = require('./blocoC');
const blocoH = require('./blocoH');
const { DOCUMENTOS, CONHECIMENTOS } = require('./bloco1_informados');

/*
 * SPED Fiscal: catálogo das opções da tela "Gerar SPED Fiscal" (etapa 3), devolvido por GET /contabil_sped_fiscal/opcoes
 * para a tela montar o formulário com o rótulo, a explicação, o tipo e o valor inicial de cada opção. Os valores
 * iniciais são os do motor (blocoC.OPCOES_PADRAO, iguais aos do form do desktop sem o que o Guia Prático não permite) e
 * os parâmetros da empresa (perfil, conta do inventário). As chaves são as aceitas por lerOpcoes() do controller.
 *
 * Tipos: sn (marcar), lista (valores em `valores`), numero, texto, inventario (escolha de um inventário encerrado),
 * contador (dados do contador, opcional: sem eles vale o cadastro da empresa), ajustes (lista de { codigo, descricao,
 * valor }), ufs (lista de siglas), documentos_papel (lista de { codDisp, modelo, serie, numAut }), ajustes_ipi (lista de
 * { indAj: '0' débito | '1' crédito, codigo (3 algarismos), descricao, valor }), exportacoes e valores_agregados (listas do
 * bloco 1: campos em bloco1_informados.js).
 */

const PERFIS = [{ valor: 'A', texto: 'A - completo' }, { valor: 'B', texto: 'B - simplificado' }, { valor: 'C', texto: 'C - simplificado (só valores)' }];
const CLASSES_INDUSTRIA = [
	{ valor: '00', texto: '00 - Industrial - transformação' },
	{ valor: '01', texto: '01 - Industrial - beneficiamento' },
	{ valor: '02', texto: '02 - Industrial - montagem' },
	{ valor: '03', texto: '03 - Industrial - acondicionamento ou reacondicionamento' },
	{ valor: '04', texto: '04 - Industrial - renovação ou recondicionamento' },
	{ valor: '05', texto: '05 - Equiparado a industrial - por opção' },
	{ valor: '06', texto: '06 - Equiparado a industrial - importação direta' },
	{ valor: '07', texto: '07 - Equiparado a industrial - por lei específica' },
	{ valor: '08', texto: '08 - Equiparado a industrial - não enquadrado nos códigos 05, 06 ou 07' },
	{ valor: '09', texto: '09 - Outros' },
];

/** Catálogo das opções, por grupo, na ordem da tela. uf = estado da empresa (opções que só existem num estado). */
function catalogo(uf) {
	const motivos = Object.entries(blocoH.MOTIVOS).map(([valor, t]) => ({ valor, texto: `${valor} - ${t}` }));
	return [
		{ grupo: 'Arquivo', chave: 'perfil', rotulo: 'Perfil de apresentação', tipo: 'lista', valores: PERFIS,
			explicacao: 'Perfil definido pela SEFAZ para a empresa. Sem escolha, vale o parâmetro "Perfil" da empresa (Empresas > Parâmetros da empresa).' },
		{ grupo: 'Arquivo', chave: 'apuracaoIpi', rotulo: 'Contribuinte do IPI (apuração do IPI)', tipo: 'sn',
			explicacao: 'Para indústria ou equiparada: gera a apuração do IPI (E500 a E530), o IPI creditado nos itens e o registro 0002.' },
		{ grupo: 'Arquivo', chave: 'clasEstabInd', rotulo: 'Classificação do estabelecimento industrial', tipo: 'lista', valores: CLASSES_INDUSTRIA, depende: 'apuracaoIpi',
			explicacao: 'Só com a apuração do IPI (registro 0002). Sem escolha, vai 00 - transformação, com aviso.' },
		{ grupo: 'Documentos', chave: 'informarPisCofins', rotulo: 'Informar PIS e COFINS nas notas', tipo: 'sn',
			explicacao: 'Leva o PIS e a COFINS às notas e aos itens. Quem entrega a EFD-Contribuições pode desmarcar.' },
		{ grupo: 'Documentos', chave: 'notasServico', rotulo: 'Escriturar notas de serviço (modelo 01)', tipo: 'sn',
			explicacao: 'Inclui as notas modelo 01 e as de CFOP 1.933/2.933 fora da NF-e. Sem a opção elas ficam de fora (a validação avisa quantas).' },
		{ grupo: 'Documentos', chave: 'gerarC101', rotulo: 'Partilha do DIFAL nas vendas a não contribuinte de outro estado', tipo: 'sn',
			explicacao: 'Gera o C101 nas saídas interestaduais para consumidor final não contribuinte com DIFAL ou FCP.' },
		{ grupo: 'Documentos', chave: 'gerarC120', rotulo: 'Importação (declaração de importação)', tipo: 'sn',
			explicacao: 'Gera o C120 com a DI/DUIMP das notas de entrada com CFOP 3.' },
		{ grupo: 'Documentos', chave: 'documentosReferenciados', rotulo: 'Documentos referenciados', tipo: 'sn',
			explicacao: 'Gera o C110/C113 com as notas referenciadas (devoluções, complementos).' },
		{ grupo: 'Documentos', chave: 'creditoPresumido', rotulo: 'Crédito presumido gravado nos itens', tipo: 'sn',
			explicacao: 'Gera o C195/C197 com o crédito presumido gravado no item da nota (código de ajuste de 10 caracteres).' },
		...(uf === 'SC' ? [{ grupo: 'Documentos', chave: 'ttd478', rotulo: 'Crédito presumido do TTD 478 (venda pela internet)', tipo: 'sn',
			explicacao: 'Só para a empresa de Santa Catarina com o TTD 478. Calcula o crédito presumido das vendas de CFOP 6.108 e o estorno nas devoluções de CFOP 2.202 (C195/C197) e gera a apuração em separado (1900). O estorno do crédito das entradas é lançado nos ajustes da apuração do ICMS.' }] : []),
		{ grupo: 'Documentos', chave: 'gerarC176', rotulo: 'Ressarcimento de ICMS ST nas saídas', tipo: 'sn',
			explicacao: 'Leva o ressarcimento de ST do mês para o arquivo. Na empresa que calcula no MaestriaTech (SPED > Ressarcimento de ST, com o mês fechado), gera o C176 no RS e lança o crédito na apuração (E111) no PR e em SC. Nas demais, gera o C176 com o cálculo do MaestriaTech desktop, se houver.' },
		{ grupo: 'Documentos', chave: 'regimeST', rotulo: 'Regime de substituição tributária do PR', tipo: 'sn',
			explicacao: 'Nas entradas com CFOP 1.403/2.403, o ICMS sai sem base e sem imposto (sem crédito).' },
		{ grupo: 'Documentos', chave: 'denegadas', rotulo: 'Notas denegadas', tipo: 'sn',
			explicacao: 'Só para períodos anteriores a 2023: a partir de então o código de nota denegada não é mais aceito.' },
		{ grupo: 'Apuração do ICMS', chave: 'saldoCredorAnterior', rotulo: 'Saldo credor do mês anterior (ICMS próprio)', tipo: 'numero',
			explicacao: 'Sem valor, vale o saldo credor a transportar do arquivo do mês anterior gerado pelo MaestriaTech.' },
		{ grupo: 'Apuração do ICMS', chave: 'ajustesApuracao', rotulo: 'Ajustes da apuração do ICMS', tipo: 'ajustes',
			explicacao: 'Outros débitos e créditos, estornos, deduções e débito especial (E111), com o código de 8 caracteres da tabela da UF.' },
		{ grupo: 'Apuração do ICMS', chave: 'informacoesAdicionais', rotulo: 'Informações adicionais da apuração', tipo: 'ajustes',
			explicacao: 'Só nas UFs que publicaram a tabela de informações adicionais (E115).' },
		{ grupo: 'Apuração do ICMS', chave: 'gerarCiap', rotulo: 'CIAP (crédito do ativo imobilizado)', tipo: 'sn',
			explicacao: 'Gera o bloco G com os bens e as parcelas do período (SPED > CIAP) e leva o crédito para a apuração do ICMS (E111), com o código de ajuste dos parâmetros da empresa. Sem bens com crédito ativado, nada é gerado.' },
		{ grupo: 'Inventário', chave: 'gerarBlocoK', rotulo: 'Estoque do bloco K', tipo: 'sn',
			explicacao: 'Gera o bloco K com o estoque do mês, apurado e fechado em SPED > Estoque do bloco K. Só vale para a empresa com o bloco K ligado nos parâmetros; nas demais, nada é gerado.' },
		{ grupo: 'Apuração da ST', chave: 'ajustesSt', rotulo: 'Ajustes da apuração da ST', tipo: 'ajustes', explicacao: 'Ajustes da ST por UF (E220).' },
		{ grupo: 'Apuração da ST', chave: 'ufsSubstituto', rotulo: 'UFs com inscrição de substituto tributário', tipo: 'ufs',
			explicacao: 'Estados em que a empresa tem inscrição de substituto: a apuração da ST dessas UFs sai mesmo sem movimento.' },
		{ grupo: 'Apuração do DIFAL/FCP', chave: 'ajustesDifal', rotulo: 'Ajustes da apuração do DIFAL e do FCP', tipo: 'ajustes', explicacao: 'Ajustes por UF (E311).' },
		{ grupo: 'Apuração do IPI', chave: 'ajustesIpi', rotulo: 'Ajustes da apuração do IPI', tipo: 'ajustes_ipi', depende: 'apuracaoIpi',
			explicacao: 'Outros débitos e créditos do IPI (E530), com o código de 3 algarismos.' },
		{ grupo: 'Inventário', chave: 'inventario', rotulo: 'Inventário', tipo: 'inventario', vazio: 'Não informar',
			explicacao: 'Inventário encerrado a informar no bloco H (em fevereiro, o de 31/12 do ano anterior é obrigatório).' },
		{ grupo: 'Inventário', chave: 'motivoInventario', rotulo: 'Motivo do inventário', tipo: 'lista', valores: motivos, depende: 'inventario' },
		{ grupo: 'Inventário', chave: 'inventarioSt', rotulo: 'Inventário dos produtos com ST', tipo: 'inventario', vazio: 'Não informar',
			explicacao: 'Estoque dos produtos com substituição tributária no dia anterior ao início do período (motivo 06), com o ICMS e o ST médios de cada um (H030). No Paraná é pedido no mês em que há recuperação do ST. Só os produtos com ST do inventário escolhido entram.' },
		{ grupo: 'Inventário', chave: 'contaInventario', rotulo: 'Conta contábil do inventário', tipo: 'numero', depende: ['inventario', 'inventarioSt'],
			explicacao: 'Código reduzido do plano contábil (obrigatória nos perfis A e B). Sem valor, vale o parâmetro da empresa.' },
		{ grupo: 'Inventário', chave: 'cstInventario', rotulo: 'CST do ICMS dos itens sem movimento', tipo: 'texto', depende: 'inventario',
			explicacao: 'Só nos motivos 02 a 05: CST usado nos itens sem nota no período.' },
		{ grupo: 'Inventário', chave: 'aliquotaInterna', rotulo: 'Alíquota interna do ICMS (%)', tipo: 'numero', depende: 'inventario',
			explicacao: 'Só nos motivos 02 a 05: calcula o ICMS dos itens tributados do inventário.' },
		{ grupo: 'Exportação', chave: 'exportacoes', rotulo: 'Exportações averbadas no mês', tipo: 'exportacoes', documentos: DOCUMENTOS, conhecimentos: CONHECIMENTOS,
			explicacao: 'Uma linha para cada DU-E com a averbação concluída no mês, com as notas de exportação ligadas a ela (1100/1105). A nota pode ser de um mês anterior.' },
		{ grupo: 'Valor agregado por município', chave: 'valoresAgregados', rotulo: 'Valores por município', tipo: 'valores_agregados',
			explicacao: 'Só para a atividade e o estado que pedem o registro 1400, usado no índice de participação dos municípios. O contador informa o código do item, o município e o valor do mês.' },
		{ grupo: 'Outras informações', chave: 'documentosPapel', rotulo: 'Documentos fiscais em formulário (papel)', tipo: 'documentos_papel',
			explicacao: 'Notas emitidas em formulário ou impressor autônomo (1700/1710). Notas eletrônicas não entram aqui.' },
		{ grupo: 'Contador', chave: 'contador', rotulo: 'Contador', tipo: 'contador',
			explicacao: 'Sem preencher, vale o contador do cadastro da empresa (Empresas > Contador).' },
	];
}

// Informações digitadas para o mês: voltam preenchidas ao gerar o mesmo período de novo
const DO_PERIODO = ['exportacoes', 'valoresAgregados'];

/** Valores iniciais das opções (motor + parâmetros da empresa + o que foi digitado no último arquivo do período). */
function padroes(parametros = {}, ultimas = null) {
	return {
		...OPCOES_PADRAO,
		perfil: ['A', 'B', 'C'].includes(String(parametros.perfil || '').toUpperCase()) ? String(parametros.perfil).toUpperCase() : 'A',
		clasEstabInd: '00',
		ttd478: !!parametros.ttd478,
		saldoCredorAnterior: null,
		motivoInventario: '01',
		contaInventario: parametros.contaInventario || null,
		inventario: null,
		inventarioSt: null,
		ajustesApuracao: [], informacoesAdicionais: [], ajustesSt: [], ufsSubstituto: [], ajustesDifal: [], ajustesIpi: [], documentosPapel: [], exportacoes: [], valoresAgregados: [],
		...Object.fromEntries(DO_PERIODO.filter((k) => Array.isArray(ultimas && ultimas[k])).map((k) => [k, ultimas[k]])),
	};
}

module.exports = { catalogo, padroes, PERFIS, CLASSES_INDUSTRIA };
