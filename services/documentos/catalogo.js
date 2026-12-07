/*
 * Modelos de documentos (SAX Web): tipos de documento, catálogo de variáveis e blocos prontos.
 *
 * Cada variável tem a chave gravada no modelo ({{grupo.campo}}), o grupo mostrado no painel do editor, o rótulo, o tipo
 * de formatação (services/documentos/formatar.js) e a descrição. "fonte" aponta para outro valor dos dados (ex.: o total
 * por extenso usa totais.geral com o tipo "extenso"). As variáveis de lista (item, servico, parcela...) só valem dentro de
 * uma linha repetida (atributo data-repetir="itens|servicos|parcelas|..." no <tr> ou no bloco). Uma lista com "pai" se
 * repete dentro da linha da lista pai (os itens de cada check-list dentro do check-list, como »»[CHEC] + »»[ITEN] do
 * desktop): o pai marca o grupo de linhas (<tbody data-repetir="checklists"> ou um <div>) e a lista filha, a linha dela.
 *
 * O motor (motor.js) só troca as variáveis que estão aqui: nada fora do catálogo chega ao documento.
 * Os dados vêm do provedor de cada tipo (provedores/venda.js), que monta o objeto { empresa, cliente, documento, ... }.
 */

/**
 * Tipos de documento (todos de cad_orca): orçamento (TIPO 1/2 em aberto), pedido (TIPO 1/2 aprovado em diante), contrato
 * (TIPO 4), ordem de serviço (TIPO 3, em qualquer fase, como o desktop: TIPO_DOC 'OS') e devolução de venda (TIPO 5, 'DV').
 */
const TIPOS = {
	orcamento_venda: {
		nome: 'Orçamento de venda', modulo: 'Vendas', provedor: 'venda',
		// SAX desktop: config_impressao.TIPO_DOC e a lista de marcadores do CadConfigImpressao.dfm
		desktop: 'OV', listaDesktop: 'OUTROS',
	},
	pedido_venda: { nome: 'Pedido de venda', modulo: 'Vendas', provedor: 'venda', desktop: 'PV', listaDesktop: 'OS' },
	contrato_venda: { nome: 'Contrato de venda', modulo: 'Vendas', provedor: 'venda', desktop: 'C', listaDesktop: 'OUTROS', contrato: true },
	ordem_servico: { nome: 'Ordem de serviço', modulo: 'Vendas', provedor: 'venda', desktop: 'OS', listaDesktop: 'OS' },
	devolucao_venda: { nome: 'Devolução de venda', modulo: 'Vendas', provedor: 'venda', desktop: 'DV', listaDesktop: 'OUTROS' },
};

/** Listas que se repetem: nome do data-repetir → nome da variável de cada linha. */
const LISTAS = {
	itens: { escopo: 'item', rotulo: 'Item (produto)', plural: 'Itens (produtos)' },
	servicos: { escopo: 'servico', rotulo: 'Serviço', plural: 'Serviços' },
	parcelas: { escopo: 'parcela', rotulo: 'Parcela', plural: 'Parcelas' },
	// Ordem de serviço: check-lists da OS (check_os), cada um com os itens marcados
	checklists: { escopo: 'checklist', rotulo: 'Check-list', plural: 'Check-lists', tipos: ['ordem_servico'] },
	checklist_itens: { escopo: 'checklist_item', rotulo: 'Item do check-list', plural: 'Itens do check-list', tipos: ['ordem_servico'], pai: 'checklists', campo: 'itens_lista' },
	// Produtos com grade (grad_orca): uma linha por grade, como »»[GRAD] do desktop
	grades: { escopo: 'grade', rotulo: 'Grade', plural: 'Grades' },
	// Cliente: contatos ativos (cli_cont) e sócios (cli_socios), como »»[CONT] e »»[SOCIO] do desktop
	contatos: { escopo: 'contato', rotulo: 'Contato do cliente', plural: 'Contatos do cliente' },
	socios: { escopo: 'socio', rotulo: 'Sócio do cliente', plural: 'Sócios do cliente' },
};
// Nome da lista de produtos conforme o tipo (na OS são as peças; na devolução, os itens devolvidos)
const ROTULO_ITENS = { ordem_servico: ['Peça (produto)', 'Peças (produtos)'], devolucao_venda: ['Item devolvido', 'Itens devolvidos'] };

/** Listas do tipo, com o nome certo dos itens. */
function listas(tipo) {
	return Object.entries(LISTAS).filter(([, l]) => !l.tipos || l.tipos.includes(tipo)).map(([chave, l]) => {
		const r = chave === 'itens' && ROTULO_ITENS[tipo];
		return { chave, escopo: l.escopo, rotulo: r ? r[0] : l.rotulo, plural: r ? r[1] : l.plural, pai: l.pai || null };
	});
}

/** Linhas da lista: as do documento ou, na lista filha, as da linha do pai (escopo). */
function linhasDaLista(chave, dados, escopo = {}) {
	const l = LISTAS[chave];
	if (!l) return [];
	if (!l.pai) return Array.isArray(dados && dados[chave]) ? dados[chave] : [];
	const pai = escopo[LISTAS[l.pai].escopo];
	return pai && Array.isArray(pai[l.campo]) ? pai[l.campo] : [];
}

// [chave, rótulo, tipo, descrição, extras]
const GRUPOS = [
	{ grupo: 'Empresa', itens: [
		['empresa.logo', 'Logomarca', 'imagem', 'Logomarca da empresa do documento (Empresas > logomarca do SAX desktop).'],
		['empresa.razao_social', 'Razão social', 'texto'],
		['empresa.nome_fantasia', 'Nome fantasia', 'texto'],
		['empresa.cnpj', 'CNPJ', 'documento'],
		['empresa.inscricao_estadual', 'Inscrição estadual', 'texto'],
		['empresa.endereco', 'Endereço', 'texto', 'Logradouro, número e complemento.'],
		['empresa.bairro', 'Bairro', 'texto'],
		['empresa.cidade', 'Cidade', 'texto'],
		['empresa.uf', 'Estado (UF)', 'texto'],
		['empresa.cidade_uf', 'Cidade/UF', 'texto'],
		['empresa.cep', 'CEP', 'cep'],
		['empresa.telefone', 'Telefone', 'telefone'],
		['empresa.fax', 'Fax', 'telefone'],
		['empresa.email', 'E-mail', 'texto'],
		['empresa.site', 'Site', 'texto'],
	] },
	{ grupo: 'Cliente', itens: [
		['cliente.codigo', 'Código', 'texto'],
		['cliente.nome', 'Nome / razão social', 'texto'],
		['cliente.apelido', 'Apelido / nome fantasia', 'texto'],
		['cliente.documento', 'CPF / CNPJ', 'documento'],
		['cliente.rg_ie', 'RG / inscrição estadual', 'texto'],
		['cliente.data_nascimento', 'Data de nascimento / fundação', 'data'],
		['cliente.endereco', 'Endereço completo', 'texto', 'Logradouro, número e complemento.'],
		['cliente.logradouro', 'Logradouro', 'texto'],
		['cliente.numero', 'Número', 'texto'],
		['cliente.complemento', 'Complemento', 'texto'],
		['cliente.bairro', 'Bairro', 'texto'],
		['cliente.cidade', 'Cidade', 'texto'],
		['cliente.uf', 'Estado (UF)', 'texto'],
		['cliente.cidade_uf', 'Cidade/UF', 'texto'],
		['cliente.cep', 'CEP', 'cep'],
		['cliente.telefone', 'Telefone comercial', 'telefone'],
		['cliente.telefone_residencial', 'Telefone residencial / fax', 'telefone'],
		['cliente.celular', 'Celular', 'telefone'],
		['cliente.email', 'E-mail', 'texto'],
		['cliente.pai', 'Nome do pai', 'texto'],
		['cliente.mae', 'Nome da mãe', 'texto'],
	] },
	{ grupo: 'Entrega', itens: [
		['entrega.endereco', 'Endereço de entrega', 'texto', 'Logradouro, número e complemento da entrega (do documento).'],
		['entrega.bairro', 'Bairro de entrega', 'texto'],
		['entrega.cidade', 'Cidade de entrega', 'texto'],
		['entrega.uf', 'Estado de entrega (UF)', 'texto'],
		['entrega.cep', 'CEP de entrega', 'cep'],
		['entrega.informacoes', 'Informações de entrega', 'texto'],
	] },
	{ grupo: 'Documento', itens: [
		['documento.numero', 'Número', 'texto'],
		['documento.tipo', 'Tipo (orçamento, pedido, contrato, OS, devolução)', 'texto'],
		['documento.situacao', 'Situação', 'texto'],
		['documento.status', 'Status', 'texto'],
		['documento.data_cadastro', 'Data de cadastro', 'data'],
		['documento.hora_cadastro', 'Hora de cadastro', 'hora'],
		['documento.data_emissao', 'Data de emissão', 'data', 'Data do pedido; sem ela, a data de cadastro.'],
		['documento.data_emissao_extenso', 'Data de emissão por extenso', 'data_extenso', '', { fonte: 'documento.data_emissao' }],
		['documento.data_aprovacao', 'Data de aprovação', 'data'],
		['documento.validade', 'Validade', 'data'],
		['documento.previsao_entrega', 'Previsão de entrega', 'data'],
		['documento.contato', 'Contato', 'texto'],
		['documento.forma_pagamento', 'Forma de pagamento', 'texto'],
		['documento.tipo_pedido', 'Tipo do pedido', 'texto'],
		['documento.id_interna', 'Identificação interna', 'texto'],
		['documento.setor', 'Setor', 'texto'],
		['documento.setor_codigo', 'Código do setor', 'texto'],
		['documento.tipo_frete', 'Frete por conta de', 'texto'],
		['documento.observacoes', 'Observações', 'texto'],
		['documento.observacoes_2', 'Observações (2)', 'texto'],
		['documento.origem', 'Pedido de origem', 'texto', 'Pedido/orçamento de onde o registro foi gerado (na devolução, a venda devolvida, quando informada).'],
		['documento.data_hoje', 'Data de hoje', 'data'],
		['documento.data_hoje_extenso', 'Data de hoje por extenso', 'data_extenso', '', { fonte: 'documento.data_hoje' }],
		['documento.hora_hoje', 'Hora atual', 'hora'],
	] },
	{ grupo: 'Transportadora', ajuda: 'Transportadora do documento; sem transportadora, o nome sai "O MESMO", como no desktop.', itens: [
		['transportadora.nome', 'Nome / razão social', 'texto'],
		['transportadora.endereco', 'Endereço', 'texto'],
		['transportadora.numero', 'Número', 'texto'],
		['transportadora.complemento', 'Complemento', 'texto'],
		['transportadora.bairro', 'Bairro', 'texto'],
		['transportadora.cidade', 'Cidade', 'texto'],
		['transportadora.uf', 'Estado (UF)', 'texto'],
		['transportadora.cep', 'CEP', 'cep'],
		['transportadora.telefone', 'Telefone', 'telefone'],
		['transportadora.celular', 'Celular', 'telefone'],
	] },
	{ grupo: 'Contatos do cliente', lista: 'contatos', ajuda: 'Contatos ativos do cliente. Use dentro de uma linha marcada com "Repetir para cada contato do cliente".', itens: [
		['contato.nome', 'Nome', 'texto'],
		['contato.data_nascimento', 'Data de nascimento', 'data'],
		['contato.telefone', 'Telefone', 'telefone'],
		['contato.ramal', 'Ramal', 'texto'],
		['contato.fax', 'Fax', 'telefone'],
		['contato.celular', 'Celular', 'telefone'],
		['contato.email', 'E-mail', 'texto'],
		['contato.setor', 'Setor', 'texto'],
		['contato.observacoes', 'Observações', 'texto'],
		['contato.endereco', 'Endereço', 'texto'],
		['contato.numero', 'Número', 'texto'],
		['contato.complemento', 'Complemento', 'texto'],
		['contato.bairro', 'Bairro', 'texto'],
		['contato.cep', 'CEP', 'cep'],
		['contato.cidade', 'Cidade', 'texto'],
		['contato.uf', 'Estado (UF)', 'texto'],
		['contato.pais', 'País', 'texto'],
		['contato.email_endereco', 'E-mail do endereço', 'texto'],
		['contato.cno', 'Código CNO', 'texto'],
		['contato.cni', 'Código CNI', 'texto'],
	] },
	{ grupo: 'Sócios do cliente', lista: 'socios', ajuda: 'Use dentro de uma linha marcada com "Repetir para cada sócio do cliente".', itens: [
		['socio.nome', 'Nome', 'texto'],
		['socio.cpf', 'CPF', 'documento'],
		['socio.data_nascimento', 'Data de nascimento', 'data'],
		['socio.quota', 'Quota', 'numero'],
	] },
	{ grupo: 'Vendedor', itens: [
		['vendedor.codigo', 'Código', 'texto'],
		['vendedor.nome', 'Nome', 'texto'],
		['vendedor.apelido', 'Apelido', 'texto'],
		['vendedor.telefone', 'Telefone', 'telefone'],
		['vendedor.celular', 'Celular', 'telefone'],
		['vendedor.email', 'E-mail', 'texto'],
	] },
	{ grupo: 'Usuário', itens: [
		['usuario.nome', 'Nome de quem imprime', 'texto'],
		['usuario.apelido', 'Apelido de quem imprime', 'texto'],
		['usuario.email', 'E-mail de quem imprime', 'texto'],
	] },
	{ grupo: 'Itens', nomes: { ordem_servico: 'Peças', devolucao_venda: 'Itens devolvidos' }, lista: 'itens', ajuda: 'Use dentro de uma linha de tabela marcada com "Repetir para cada item".', itens: [
		['item.sequencia', 'Sequência', 'inteiro'],
		['item.codigo', 'Código do produto', 'texto'],
		['item.codigo_barras', 'Código de barras / nº do fabricante', 'texto'],
		['item.identificacao_1', 'Identificação 1', 'texto', 'Número original do produto (no desktop, "Identificação 1").'],
		['item.identificacao_2', 'Identificação 2', 'texto', 'Outro código do produto (no desktop, "Identificação 2").'],
		['item.descricao', 'Descrição', 'texto'],
		['item.complemento', 'Complemento', 'texto'],
		['item.referencia', 'Referência', 'texto'],
		['item.marca', 'Marca', 'texto'],
		['item.ncm', 'Classificação fiscal (NCM)', 'texto'],
		['item.unidade', 'Unidade', 'texto'],
		['item.quantidade', 'Quantidade', 'quantidade'],
		['item.unitario', 'Valor unitário', 'moeda'],
		['item.desconto', 'Desconto (valor)', 'moeda'],
		['item.percentual_desconto', 'Desconto (%)', 'percentual'],
		['item.unitario_liquido', 'Valor unitário com desconto', 'moeda'],
		['item.total_bruto', 'Total sem desconto', 'moeda'],
		['item.total', 'Total', 'moeda'],
		['item.percentual_ipi', 'Alíquota do IPI', 'texto', 'Em % ou, no IPI por unidade, o valor por unidade.'],
		['item.ipi', 'Valor do IPI', 'moeda'],
		['item.icms_st_unitario', 'ICMS-ST unitário', 'moeda'],
		['item.icms_st', 'ICMS-ST do item', 'moeda'],
		['item.unitario_tributos', 'Valor unitário + tributos', 'moeda', 'Total do item com desconto, IPI e ICMS-ST, dividido pela quantidade.'],
		['item.total_tributos', 'Total + tributos', 'moeda', 'Total do item com desconto, mais IPI e ICMS-ST.'],
		['item.aprovado', 'Aprovado', 'texto', 'Aprovado, reprovado, garantia, cortesia, produção, trazido ou repasse.'],
		['item.estoque', 'Estoque', 'quantidade', 'Estoque do produto no setor do documento.'],
	] },
	{ grupo: 'Serviços', lista: 'servicos', ajuda: 'Use dentro de uma linha de tabela marcada com "Repetir para cada serviço".', itens: [
		['servico.sequencia', 'Sequência', 'inteiro'],
		['servico.codigo', 'Código do serviço', 'texto'],
		['servico.descricao', 'Descrição', 'texto'],
		['servico.complemento', 'Complemento', 'texto'],
		['servico.quantidade', 'Quantidade', 'quantidade'],
		['servico.unitario', 'Valor unitário', 'moeda'],
		['servico.desconto', 'Desconto (valor)', 'moeda'],
		['servico.percentual_desconto', 'Desconto (%)', 'percentual'],
		['servico.total_bruto', 'Total sem desconto', 'moeda'],
		['servico.total', 'Total', 'moeda'],
		['servico.grupo', 'Grupo do serviço', 'texto'],
		['servico.aprovado', 'Aprovado', 'texto', 'Aprovado, reprovado, garantia, contrato, cortesia ou trazido.'],
	] },
	{ grupo: 'Grades', lista: 'grades', ajuda: 'Produtos com grade, uma linha por grade. Use dentro de uma linha marcada com "Repetir para cada grade".', itens: [
		['grade.sequencia', 'Sequência', 'inteiro'],
		['grade.codigo', 'Código da grade', 'texto'],
		['grade.referencia', 'Referência / nº original', 'texto'],
		['grade.descricao', 'Descrição', 'texto'],
		['grade.descricao_reduzida', 'Descrição reduzida', 'texto'],
		['grade.aplicacao', 'Aplicação', 'texto'],
		['grade.marca', 'Marca', 'texto'],
		['grade.ncm', 'Classificação fiscal (NCM)', 'texto'],
		['grade.unidade', 'Unidade', 'texto'],
		['grade.quantidade', 'Quantidade', 'quantidade'],
		['grade.unitario', 'Valor unitário', 'moeda'],
		['grade.desconto_unitario', 'Desconto unitário', 'moeda'],
		['grade.unitario_liquido', 'Valor unitário com desconto', 'moeda'],
		['grade.total_bruto', 'Total sem desconto', 'moeda'],
		['grade.desconto', 'Desconto (valor)', 'moeda'],
		['grade.percentual_desconto', 'Desconto (%)', 'percentual'],
		['grade.total', 'Total', 'moeda'],
	] },
	{ grupo: 'Parcelas', lista: 'parcelas', ajuda: 'Use dentro de uma linha de tabela marcada com "Repetir para cada parcela".', itens: [
		['parcela.numero', 'Número da parcela', 'inteiro'],
		['parcela.vencimento', 'Vencimento', 'data'],
		['parcela.dias', 'Dias para o vencimento', 'inteiro', 'Dias entre a emissão do documento e o vencimento.'],
		['parcela.valor', 'Valor', 'moeda'],
		['parcela.valor_extenso', 'Valor por extenso', 'extenso', '', { fonte: 'parcela.valor' }],
		['parcela.tipo_recebimento', 'Tipo de recebimento', 'texto'],
	] },
	{ grupo: 'Totais', itens: [
		['totais.produtos_bruto', 'Produtos sem desconto', 'moeda'],
		['totais.desconto_produtos', 'Desconto dos produtos', 'moeda'],
		['totais.produtos', 'Produtos com desconto', 'moeda'],
		['totais.servicos_bruto', 'Serviços sem desconto', 'moeda'],
		['totais.desconto_servicos', 'Desconto dos serviços', 'moeda'],
		['totais.servicos', 'Serviços com desconto', 'moeda'],
		['totais.descontos', 'Total dos descontos', 'moeda'],
		['totais.percentual_descontos', 'Total dos descontos (%)', 'percentual'],
		['totais.frete', 'Frete', 'moeda'],
		['totais.seguro', 'Seguro', 'moeda'],
		['totais.outras_despesas', 'Outras despesas', 'moeda'],
		['totais.ipi', 'IPI', 'moeda'],
		['totais.icms_st', 'ICMS ST', 'moeda'],
		['totais.iss', 'ISSQN', 'moeda'],
		['totais.geral_bruto', 'Total geral sem desconto', 'moeda'],
		['totais.geral', 'Total geral', 'moeda'],
		['totais.geral_rs', 'Total geral com R$', 'moeda_rs', '', { fonte: 'totais.geral' }],
		['totais.geral_extenso', 'Total geral por extenso', 'extenso', '', { fonte: 'totais.geral' }],
		['totais.parcelas', 'Soma das parcelas', 'moeda'],
		['totais.parcelas_extenso', 'Soma das parcelas por extenso', 'extenso', '', { fonte: 'totais.parcelas' }],
		['totais.quantidade_itens', 'Quantidade de itens (linhas)', 'inteiro'],
		['totais.quantidade_produtos', 'Soma das quantidades dos produtos', 'quantidade'],
		['totais.quantidade_servicos', 'Quantidade de serviços (linhas)', 'inteiro'],
		['totais.quantidade_parcelas', 'Quantidade de parcelas', 'inteiro'],
		['totais.quantidade_parcelas_extenso', 'Quantidade de parcelas por extenso', 'numero_extenso', '', { fonte: 'totais.quantidade_parcelas' }],
	] },
	{ grupo: 'Ordem de serviço', tipos: ['ordem_servico'], itens: [
		['os.tipo_codigo', 'Código do tipo de OS', 'texto'],
		['os.tipo', 'Tipo de OS', 'texto'],
		['os.local', 'Externa / interna', 'texto'],
		['os.data_aprovacao', 'Data de aprovação', 'data'],
		['os.hora_aprovacao', 'Hora de aprovação', 'hora'],
		['os.data_inicio', 'Início do serviço (data)', 'data'],
		['os.hora_inicio', 'Início do serviço (hora)', 'hora'],
		['os.data_termino', 'Término do serviço (data)', 'data'],
		['os.hora_termino', 'Término do serviço (hora)', 'hora'],
		['os.tecnico_orcamento', 'Técnico do orçamento', 'texto'],
		['os.tecnico_execucao_codigo', 'Técnico da execução: código', 'texto'],
		['os.tecnico_execucao', 'Técnico da execução: nome', 'texto'],
		['os.tecnico_execucao_apelido', 'Técnico da execução: apelido', 'texto'],
		['os.defeito', 'Defeito / observação (1)', 'texto', 'Campo de observações da OS (no desktop, "Defeito/Observação (1)").'],
		['os.solucao', 'Solução / observação (2)', 'texto', 'Segundo campo de observações da OS (no desktop, "Solução/Observação (2)").'],
		['os.data_garantia', 'Garantia até', 'data'],
		['os.dias_garantia', 'Dias de garantia', 'inteiro'],
		['os.nf_entrada', 'Nota fiscal de entrada do produto', 'texto'],
		['os.pedido_compra', 'Pedido de compra do cliente', 'texto'],
		['os.lote', 'Lote do produto', 'texto', 'Lote do produto locado atendido na OS.'],
	] },
	{ grupo: 'Produto do cliente', tipos: ['ordem_servico'], ajuda: 'Equipamento do cliente atendido na OS (Clientes > Produtos do cliente).', itens: [
		['equipamento.codigo', 'Código', 'texto'],
		['equipamento.descricao', 'Descrição', 'texto'],
		['equipamento.marca', 'Marca', 'texto'],
		['equipamento.modelo', 'Modelo', 'texto'],
		['equipamento.serie', 'Série', 'texto'],
		['equipamento.patrimonio', 'Patrimônio', 'texto'],
		['equipamento.voltagem', 'Voltagem', 'texto'],
		['equipamento.cor', 'Cor', 'texto'],
		['equipamento.acessorio', 'Acessórios', 'texto'],
		['equipamento.observacao_cliente', 'Observação do cliente', 'texto'],
		['equipamento.observacao_oficina', 'Observação da oficina', 'texto'],
		['equipamento.defeito', 'Defeito informado', 'texto'],
	] },
	{ grupo: 'Check-lists', tipos: ['ordem_servico'], lista: 'checklists', ajuda: 'Use dentro de uma linha marcada com "Repetir para cada check-list".', itens: [
		['checklist.codigo', 'Código do check-list', 'texto'],
		['checklist.descricao', 'Check-list', 'texto'],
		['checklist.itens', 'Itens marcados', 'texto', 'Itens do check-list marcados na OS, separados por vírgula.'],
	] },
	{ grupo: 'Itens do check-list', tipos: ['ordem_servico'], lista: 'checklist_itens', ajuda: 'Um item marcado por linha, dentro do check-list: use numa linha marcada com "Repetir para cada item do check-list", dentro do grupo de linhas que repete o check-list.', itens: [
		['checklist_item.codigo', 'Código do item', 'texto'],
		['checklist_item.descricao', 'Item', 'texto'],
	] },
	{ grupo: 'Contrato', tipos: ['contrato_venda'], itens: [
		['contrato.inicio_vigencia', 'Início da vigência', 'data'],
		['contrato.inicio_vigencia_extenso', 'Início da vigência por extenso', 'data_extenso', '', { fonte: 'contrato.inicio_vigencia' }],
		['contrato.fim_vigencia', 'Fim da vigência', 'data'],
		['contrato.fim_vigencia_extenso', 'Fim da vigência por extenso', 'data_extenso', '', { fonte: 'contrato.fim_vigencia' }],
		['contrato.meses_vigencia', 'Meses de vigência', 'inteiro'],
		['contrato.meses_vigencia_extenso', 'Meses de vigência por extenso', 'numero_extenso', '', { fonte: 'contrato.meses_vigencia' }],
		['contrato.dias_vigencia', 'Dias de vigência', 'inteiro'],
		['contrato.periodicidade', 'Periodicidade das parcelas', 'texto'],
		['contrato.dia_vencimento', 'Dia do vencimento', 'inteiro'],
		['contrato.valor_parcela', 'Valor da parcela', 'moeda', 'Valor da primeira parcela do contrato.'],
		['contrato.valor_parcela_extenso', 'Valor da parcela por extenso', 'extenso', '', { fonte: 'contrato.valor_parcela' }],
		['contrato.desconto_vencimento', 'Desconto até o vencimento', 'moeda'],
		['contrato.data_fechamento', 'Data de fechamento', 'data'],
		['contrato.cliente_financeiro', 'Cliente financeiro', 'texto'],
		['contrato.responsavel_financeiro', 'Responsável financeiro', 'texto'],
		['contrato.representante_nome', 'Representante legal: nome', 'texto'],
		['contrato.representante_cpf', 'Representante legal: CPF', 'documento'],
		['contrato.representante_rg', 'Representante legal: RG', 'texto'],
		['contrato.testemunha1_nome', 'Testemunha 1: nome', 'texto'],
		['contrato.testemunha1_cpf', 'Testemunha 1: CPF', 'documento'],
		['contrato.testemunha1_rg', 'Testemunha 1: RG', 'texto'],
		['contrato.testemunha2_nome', 'Testemunha 2: nome', 'texto'],
		['contrato.testemunha2_cpf', 'Testemunha 2: CPF', 'documento'],
		['contrato.testemunha2_rg', 'Testemunha 2: RG', 'texto'],
	] },
	{ grupo: 'Assinaturas', itens: [
		['assinaturas.local_data', 'Local e data', 'texto', 'Cidade da empresa e a data de hoje por extenso ("Maringá, 15 de novembro de 2026").'],
		['assinaturas.cliente_nome', 'Nome do cliente', 'texto', '', { fonte: 'cliente.nome' }],
		['assinaturas.cliente_documento', 'CPF/CNPJ do cliente', 'documento', '', { fonte: 'cliente.documento' }],
		['assinaturas.empresa_nome', 'Razão social da empresa', 'texto', '', { fonte: 'empresa.razao_social' }],
		['assinaturas.empresa_cnpj', 'CNPJ da empresa', 'documento', '', { fonte: 'empresa.cnpj' }],
		['assinaturas.vendedor_nome', 'Nome do vendedor', 'texto', '', { fonte: 'vendedor.nome' }],
	] },
	{ grupo: 'Página', pagina: true, ajuda: 'Use no cabeçalho ou no rodapé: o número muda em cada página do PDF.', itens: [
		['pagina.numero', 'Número da página', 'pagina'],
		['pagina.total', 'Total de páginas', 'pagina'],
	] },
];

/** Variáveis do tipo: { chave: { chave, grupo, rotulo, tipo, descricao, fonte, lista } }. */
function variaveis(tipo) {
	const t = TIPOS[tipo];
	const saida = {};
	if (!t) return saida;
	for (const g of GRUPOS) {
		if (g.tipos && !g.tipos.includes(tipo)) continue;
		for (const [chave, rotulo, formato, descricao, extras] of g.itens) {
			saida[chave] = { chave, grupo: (g.nomes && g.nomes[tipo]) || g.grupo, rotulo, tipo: formato, descricao: descricao || '', fonte: (extras && extras.fonte) || chave, lista: g.lista || null };
		}
	}
	return saida;
}

/** Grupos para o painel do editor (com o exemplo de cada variável, quando informado). */
function grupos(tipo, exemplos = {}) {
	const t = TIPOS[tipo];
	if (!t) return [];
	return GRUPOS.filter((g) => !g.tipos || g.tipos.includes(tipo)).map((g) => ({
		grupo: (g.nomes && g.nomes[tipo]) || g.grupo, lista: g.lista || null, ajuda: g.ajuda || '',
		itens: g.itens.map(([chave, rotulo, formato, descricao]) => ({ chave, rotulo, tipo: formato, descricao: descricao || '', exemplo: exemplos[chave] ?? '' })),
	}));
}

// ----------------------------------------------------------------------------------------------- blocos

const CABECALHO_EMPRESA = `<table class="doc-sem-borda" style="width:100%"><tbody><tr>
<td style="width:28%;vertical-align:middle"><img src="{{empresa.logo}}" alt="Logomarca" style="max-height:60px"></td>
<td style="width:72%;text-align:right;vertical-align:middle"><strong style="font-size:13pt">{{empresa.razao_social}}</strong><br>
CNPJ {{empresa.cnpj}} · IE {{empresa.inscricao_estadual}}<br>
{{empresa.endereco}} · {{empresa.bairro}} · {{empresa.cidade_uf}} · CEP {{empresa.cep}}<br>
{{empresa.telefone}} · {{empresa.email}}</td>
</tr></tbody></table><hr>`;

const DADOS_CLIENTE = `<table class="doc-tabela" style="width:100%"><tbody>
<tr><td colspan="2"><strong>Cliente:</strong> {{cliente.codigo}} - {{cliente.nome}}</td><td><strong>CPF/CNPJ:</strong> {{cliente.documento}}</td></tr>
<tr><td colspan="2"><strong>Endereço:</strong> {{cliente.endereco}} - {{cliente.bairro}}</td><td><strong>RG/IE:</strong> {{cliente.rg_ie}}</td></tr>
<tr><td><strong>Cidade:</strong> {{cliente.cidade_uf}}</td><td><strong>CEP:</strong> {{cliente.cep}}</td><td><strong>Telefone:</strong> {{cliente.telefone}} {{cliente.celular}}</td></tr>
<tr><td colspan="3"><strong>E-mail:</strong> {{cliente.email}}</td></tr>
</tbody></table><p></p>`;

const TABELA_ITENS = `<table class="doc-tabela" data-se="totais.quantidade_itens" data-se-op="maior" data-se-valor="0" style="width:100%"><thead><tr>
<th style="width:6%;text-align:center">Item</th><th style="width:12%">Código</th><th>Descrição</th><th style="width:7%;text-align:center">Un.</th>
<th style="width:10%;text-align:right">Qtde.</th><th style="width:13%;text-align:right">Unitário</th><th style="width:14%;text-align:right">Total</th>
</tr></thead><tbody>
<tr data-repetir="itens"><td style="text-align:center">{{item.sequencia}}</td><td>{{item.codigo}}</td><td>{{item.descricao}} {{item.complemento}}</td>
<td style="text-align:center">{{item.unidade}}</td><td style="text-align:right">{{item.quantidade}}</td><td style="text-align:right">{{item.unitario_liquido}}</td><td style="text-align:right">{{item.total}}</td></tr>
</tbody></table><p></p>`;

const TABELA_SERVICOS = `<table class="doc-tabela" data-se="totais.quantidade_servicos" data-se-op="maior" data-se-valor="0" style="width:100%"><thead><tr>
<th style="width:6%;text-align:center">Item</th><th style="width:12%">Código</th><th>Serviço</th>
<th style="width:10%;text-align:right">Qtde.</th><th style="width:13%;text-align:right">Unitário</th><th style="width:14%;text-align:right">Total</th>
</tr></thead><tbody>
<tr data-repetir="servicos"><td style="text-align:center">{{servico.sequencia}}</td><td>{{servico.codigo}}</td><td>{{servico.descricao}} {{servico.complemento}}</td>
<td style="text-align:right">{{servico.quantidade}}</td><td style="text-align:right">{{servico.unitario}}</td><td style="text-align:right">{{servico.total}}</td></tr>
</tbody></table><p></p>`;

const TABELA_PARCELAS = `<table class="doc-tabela" data-se="totais.quantidade_parcelas" data-se-op="maior" data-se-valor="0" style="width:70%"><thead><tr>
<th style="width:15%;text-align:center">Parcela</th><th style="width:25%;text-align:center">Vencimento</th><th style="width:25%;text-align:right">Valor</th><th>Forma</th>
</tr></thead><tbody>
<tr data-repetir="parcelas"><td style="text-align:center">{{parcela.numero}}</td><td style="text-align:center">{{parcela.vencimento}}</td><td style="text-align:right">{{parcela.valor}}</td><td>{{parcela.tipo_recebimento}}</td></tr>
</tbody></table><p></p>`;

const TOTAIS = `<table class="doc-sem-borda" style="width:100%"><tbody><tr>
<td style="width:55%;vertical-align:top"><strong>Forma de pagamento:</strong> {{documento.forma_pagamento}}</td>
<td style="width:45%;vertical-align:top"><table class="doc-tabela" style="width:100%"><tbody>
<tr><td>Produtos</td><td style="text-align:right">{{totais.produtos_bruto}}</td></tr>
<tr><td>Serviços</td><td style="text-align:right">{{totais.servicos_bruto}}</td></tr>
<tr data-se="totais.descontos" data-se-op="maior" data-se-valor="0"><td>Descontos</td><td style="text-align:right">- {{totais.descontos}}</td></tr>
<tr data-se="totais.frete" data-se-op="maior" data-se-valor="0"><td>Frete</td><td style="text-align:right">{{totais.frete}}</td></tr>
<tr><td><strong>Total geral</strong></td><td style="text-align:right"><strong>{{totais.geral_rs}}</strong></td></tr>
</tbody></table></td></tr></tbody></table>
<p style="text-align:right"><em>({{totais.geral_extenso}})</em></p>`;

const ASSINATURAS = `<p>{{assinaturas.local_data}}.</p><p></p>
<table class="doc-sem-borda" style="width:100%"><tbody><tr>
<td style="width:50%;text-align:center;padding-top:30px">______________________________________<br>{{assinaturas.empresa_nome}}<br>CNPJ {{assinaturas.empresa_cnpj}}</td>
<td style="width:50%;text-align:center;padding-top:30px">______________________________________<br>{{assinaturas.cliente_nome}}<br>CPF/CNPJ {{assinaturas.cliente_documento}}</td>
</tr></tbody></table>`;

const TESTEMUNHAS = `<p><strong>Testemunhas:</strong></p>
<table class="doc-sem-borda" style="width:100%"><tbody><tr>
<td style="width:50%;text-align:center;padding-top:30px">______________________________________<br>{{contrato.testemunha1_nome}}<br>CPF {{contrato.testemunha1_cpf}}</td>
<td style="width:50%;text-align:center;padding-top:30px">______________________________________<br>{{contrato.testemunha2_nome}}<br>CPF {{contrato.testemunha2_cpf}}</td>
</tr></tbody></table>`;

const VIGENCIA = `<p><strong>Vigência:</strong> de {{contrato.inicio_vigencia}} a {{contrato.fim_vigencia}} ({{contrato.meses_vigencia}} meses), em {{totais.quantidade_parcelas}} parcelas de R$ {{contrato.valor_parcela}} ({{contrato.valor_parcela_extenso}}), periodicidade {{contrato.periodicidade}}, com vencimento no dia {{contrato.dia_vencimento}}.</p>`;

const RODAPE_PAGINA = '<p style="text-align:right;font-size:8pt">{{empresa.razao_social}} · Página {{pagina.numero}} de {{pagina.total}}</p>';

const DADOS_OS = `<table class="doc-tabela" style="width:100%"><tbody>
<tr><td><strong>Tipo de OS:</strong> {{os.tipo}}</td><td><strong>Atendimento:</strong> {{os.local}}</td><td><strong>Técnico:</strong> {{os.tecnico_execucao}}</td></tr>
<tr><td><strong>Abertura:</strong> {{documento.data_cadastro}} {{documento.hora_cadastro}}</td><td><strong>Início:</strong> {{os.data_inicio}} {{os.hora_inicio}}</td><td><strong>Término:</strong> {{os.data_termino}} {{os.hora_termino}}</td></tr>
<tr data-se="os.defeito" data-se-op="preenchido"><td colspan="3"><strong>Defeito / observação:</strong> {{os.defeito}}</td></tr>
<tr data-se="os.solucao" data-se-op="preenchido"><td colspan="3"><strong>Solução:</strong> {{os.solucao}}</td></tr>
<tr data-se="os.data_garantia" data-se-op="preenchido"><td colspan="3"><strong>Garantia até:</strong> {{os.data_garantia}}</td></tr>
</tbody></table><p></p>`;

const EQUIPAMENTO = `<table class="doc-tabela" data-se="equipamento.descricao" data-se-op="preenchido" style="width:100%"><tbody>
<tr><th colspan="3">Produto do cliente</th></tr>
<tr><td colspan="2"><strong>Equipamento:</strong> {{equipamento.codigo}} - {{equipamento.descricao}}</td><td><strong>Série:</strong> {{equipamento.serie}}</td></tr>
<tr><td><strong>Marca/modelo:</strong> {{equipamento.marca}} {{equipamento.modelo}}</td><td><strong>Patrimônio:</strong> {{equipamento.patrimonio}}</td><td><strong>Voltagem:</strong> {{equipamento.voltagem}}</td></tr>
<tr><td colspan="3"><strong>Acessórios:</strong> {{equipamento.acessorio}}</td></tr>
<tr data-se="equipamento.defeito" data-se-op="preenchido"><td colspan="3"><strong>Defeito informado:</strong> {{equipamento.defeito}}</td></tr>
</tbody></table><p></p>`;

const CHECKLISTS = `<table class="doc-tabela" style="width:100%"><thead><tr><th style="width:35%">Check-list</th><th>Itens conferidos</th></tr></thead><tbody>
<tr data-repetir="checklists"><td>{{checklist.descricao}}</td><td>{{checklist.itens}}</td></tr>
</tbody></table><p></p>`;

const TERMO_DEVOLUCAO = `<h3 style="text-align:center">TERMO DE DEVOLUÇÃO Nº {{documento.numero}}</h3>
<p style="text-align:justify">Recebemos de {{cliente.nome}}, CPF/CNPJ {{cliente.documento}}, em {{documento.data_cadastro}}, os itens abaixo em devolução<span data-se="documento.origem" data-se-op="preenchido"> referentes ao pedido {{documento.origem}}</span>, no valor total de R$ {{totais.geral}} ({{totais.geral_extenso}}).</p>`;

const BLOCOS = [
	{ chave: 'cabecalho_empresa', nome: 'Cabeçalho da empresa com logomarca', icone: 'fa-building', html: CABECALHO_EMPRESA },
	{ chave: 'dados_cliente', nome: 'Dados do cliente', icone: 'fa-user', html: DADOS_CLIENTE },
	{ chave: 'dados_os', nome: 'Dados da ordem de serviço', icone: 'fa-tools', html: DADOS_OS, tipos: ['ordem_servico'] },
	{ chave: 'equipamento', nome: 'Produto do cliente (equipamento)', icone: 'fa-laptop-medical', html: EQUIPAMENTO, tipos: ['ordem_servico'] },
	{ chave: 'termo_devolucao', nome: 'Termo de devolução', icone: 'fa-undo', html: TERMO_DEVOLUCAO, tipos: ['devolucao_venda'] },
	{ chave: 'tabela_itens', nome: 'Tabela de itens', nomes: { ordem_servico: 'Tabela de peças', devolucao_venda: 'Tabela de itens devolvidos' }, icone: 'fa-boxes', html: TABELA_ITENS },
	{ chave: 'tabela_servicos', nome: 'Tabela de serviços', icone: 'fa-tools', html: TABELA_SERVICOS },
	{ chave: 'tabela_parcelas', nome: 'Tabela de parcelas', icone: 'fa-calendar-alt', html: TABELA_PARCELAS },
	{ chave: 'checklists', nome: 'Check-lists da OS', icone: 'fa-tasks', html: CHECKLISTS, tipos: ['ordem_servico'] },
	{ chave: 'totais', nome: 'Totais e forma de pagamento', icone: 'fa-calculator', html: TOTAIS },
	{ chave: 'vigencia', nome: 'Vigência do contrato', icone: 'fa-file-signature', html: VIGENCIA, tipos: ['contrato_venda'] },
	{ chave: 'assinaturas', nome: 'Assinaturas (empresa e cliente)', icone: 'fa-signature', html: ASSINATURAS },
	{ chave: 'testemunhas', nome: 'Testemunhas', icone: 'fa-user-friends', html: TESTEMUNHAS, tipos: ['contrato_venda'] },
	{ chave: 'rodape_pagina', nome: 'Rodapé com "Página X de Y"', icone: 'fa-shoe-prints', html: RODAPE_PAGINA, area: 'rodape' },
];

function blocos(tipo) {
	const t = TIPOS[tipo];
	if (!t) return [];
	return BLOCOS.filter((b) => !b.tipos || b.tipos.includes(tipo)).map(({ tipos: _t, nomes, ...b }) => ({ ...b, nome: (nomes && nomes[tipo]) || b.nome }));
}

module.exports = { TIPOS, LISTAS, GRUPOS, variaveis, grupos, blocos, listas, linhasDaLista };
